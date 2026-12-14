/**
 * Shared Cloudinary helpers — one signing/serialization path for every image
 * upload in the app (admin upload route, customer store photos, signup photos).
 *
 * Uses the UNSIGNED-by-browser, SIGNED-by-server REST upload: sha1(sorted params
 * + api_secret), same scheme as /api/admin/upload. Photos of customer stores
 * live in the `dmk-mart/customers/` folder of the site's existing Cloudinary
 * account (CLOUDINARY_CLOUD_NAME / CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET).
 */
import { createHash } from "crypto";

const MAX_BYTES = 8 * 1024 * 1024; // 8 MB — matches /api/admin/upload
export const ALLOWED_PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"];

export function cloudinaryCreds() {
  const cloud = process.env.CLOUDINARY_CLOUD_NAME || "";
  const key = process.env.CLOUDINARY_API_KEY || "";
  const secret = process.env.CLOUDINARY_API_SECRET || "";
  return { cloud, key, secret };
}

export function isCloudinaryConfigured(): boolean {
  const { cloud, key, secret } = cloudinaryCreds();
  return Boolean(cloud && key && secret);
}

export type PhotoUploadResult = { url: string; bytes: number; type: string };

/** Validate one incoming photo file. Returns a short error message or null. */
export function photoFileError(file: File, maxBytes = MAX_BYTES): string | null {
  if (!ALLOWED_PHOTO_TYPES.includes(file.type)) {
    return `${file.name || "File"}: unsupported type — use JPG, PNG, WEBP, GIF or AVIF`;
  }
  if (file.size > maxBytes) {
    return `${file.name || "File"}: larger than 8 MB — please upload a smaller photo`;
  }
  if (file.size === 0) {
    return `${file.name || "File"}: empty file`;
  }
  return null;
}

/** Sign + POST one image to Cloudinary. Throws with a human-readable message. */
export async function uploadImageToCloudinary(file: File, folder: string, publicId?: string): Promise<PhotoUploadResult> {
  const { cloud, key, secret } = cloudinaryCreds();
  if (!cloud || !key || !secret) throw new Error("Cloudinary is not configured (CLOUDINARY_* env vars missing).");

  // params must be sorted alphabetically for the signature; public_id sorts
  // between folder and timestamp
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHash("sha1")
    .update(publicId
      ? `folder=${folder}&public_id=${publicId}&timestamp=${timestamp}${secret}`
      : `folder=${folder}&timestamp=${timestamp}${secret}`)
    .digest("hex");

  const body = new FormData();
  body.append("file", file, file.name || "photo");
  body.append("api_key", key);
  body.append("timestamp", String(timestamp));
  body.append("folder", folder);
  if (publicId) body.append("public_id", publicId);
  body.append("signature", signature);

  let result: { secure_url?: string; error?: { message?: string } };
  try {
    const res = await fetch(`https://api.cloudinary.com/v1_1/${cloud}/image/upload`, { method: "POST", body });
    result = await res.json();
  } catch {
    throw new Error("Could not reach Cloudinary. Check network/firewall.");
  }
  if (!result.secure_url) {
    throw new Error(result.error?.message || `Cloudinary upload failed`);
  }
  return { url: result.secure_url, bytes: file.size, type: file.type };
}

/** Extract the Cloudinary public_id (folder + name, no extension) from a secure_url. */
export function cloudinaryPublicIdFromUrl(url: string): string | null {
  try {
    const u = new URL(url);
    // .../image/upload/v1750000000/dmk-mart/customers/abc123.jpg → dmk-mart/customers/abc123
    const m = u.pathname.match(/\/image\/upload\/(?:v\d+\/)?(.+?)(\.[a-zA-Z0-9]+)?$/);
    return m?.[1] ? decodeURIComponent(m[1]) : null;
  } catch {
    return null;
  }
}

/** Best-effort delete from Cloudinary (never throws — a lingering file is harmless). */
export async function destroyImageFromCloudinary(url: string): Promise<void> {
  try {
    const { cloud, key, secret } = cloudinaryCreds();
    const publicId = cloudinaryPublicIdFromUrl(url);
    if (!cloud || !key || !secret || !publicId) return;
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = createHash("sha1").update(`public_id=${publicId}&timestamp=${timestamp}${secret}`).digest("hex");
    const body = new FormData();
    body.append("api_key", key);
    body.append("timestamp", String(timestamp));
    body.append("public_id", publicId);
    body.append("signature", signature);
    await fetch(`https://api.cloudinary.com/v1_1/${cloud}/image/destroy`, { method: "POST", body });
  } catch { /* non-blocking */ }
}

/**
 * Only trust store-photo URLs that point at OUR Cloudinary cloud inside the
 * customers folder — the JSON-register path (pre-uploaded URLs) and the delete
 * endpoints filter through this so a caller can't inject arbitrary URLs or
 * make the server sign deletions of unrelated assets.
 */
export function isOwnCustomerPhotoUrl(url: string): boolean {
  const { cloud } = cloudinaryCreds();
  if (!cloud) return false;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.hostname !== "res.cloudinary.com") return false;
    if (!u.pathname.startsWith(`/image/upload/`)) return false;
    return u.pathname.includes(`/${cloud}/image/upload/`) && u.pathname.includes("/dmk-mart/customers/");
  } catch {
    return false;
  }
}

/** Parse the Customer.storePhotos JSON column into a clean URL array. */
export function parseStorePhotos(raw: string | null | undefined): string[] {
  try {
    const parsed: unknown = JSON.parse(raw || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === "string" && v.startsWith("http")).slice(0, 12);
  } catch {
    return [];
  }
}

export const CUSTOMER_PHOTOS_FOLDER = "dmk-mart/customers";
export const CUSTOMER_PHOTOS_MAX = 12; // hard cap per customer (signup allows 6)
export const SIGNUP_PHOTOS_MAX = 6;
