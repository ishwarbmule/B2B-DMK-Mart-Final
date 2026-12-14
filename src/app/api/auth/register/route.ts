/** POST /api/auth/register — B2B account signup. Tier/pricing is NEVER self-selected:
 *  the buyer only declares a business type (no pricing shown); DMK Mart assigns the
 *  price tier at approval time from the admin panel.
 *
 *  STORE PHOTOS: the buyer may attach up to 6 shop photos at signup.
 *  Two accepted bodies:
 *   • multipart/form-data — all fields as strings + `photos` file entries
 *     (uploaded server-side straight to Cloudinary `dmk-mart/customers/`)
 *   • application/json — the legacy shape, optionally with pre-uploaded
 *     `storePhotos` URLs (only our own Cloudinary customer-folder URLs pass)
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createHash } from "crypto";
import { db } from "@/lib/db";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import {
  CUSTOMER_PHOTOS_FOLDER, SIGNUP_PHOTOS_MAX, isOwnCustomerPhotoUrl,
  photoFileError, uploadImageToCloudinary,
} from "@/lib/cloudinary";

const baseSchema = z.object({
  name: z.string().min(2),
  shopName: z.string().min(2),
  phone: z.string().regex(/^[6-9]\d{9}$/),
  email: z.string().email().optional().or(z.literal("")),
  password: z.string().min(6),
  customerType: z.enum(["RETAILER", "WHOLESALE", "SEMI_WHOLESALE", "DISTRIBUTOR"]),
  gstin: z.string().optional().or(z.literal("")),
  city: z.string().min(2, "Enter your city (delivery location)"),
  pincode: z.string().regex(/^\d{6}$/, "Enter the 6-digit pincode of your location"), // buyer location → nearest warehouse
  address: z.string().optional().or(z.literal("")),
  // Store map — pin dropped on the signup map. Required so the admin Store Map
  // section shows every customer store (lat/lng validated range; source = MAP|GPS).
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  geoSource: z.enum(["MAP", "GPS"]).default("MAP"),
  // pre-uploaded photo URLs (JSON path only) — validated before they're saved
  storePhotos: z.array(z.string()).max(SIGNUP_PHOTOS_MAX).optional(),
});

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** Pull all signup fields out of a multipart form. lat/lng arrive as strings. */
function fieldsFromForm(form: FormData): Record<string, unknown> {
  const keys = ["name", "shopName", "phone", "email", "password", "customerType", "gstin", "city", "pincode", "address", "lat", "lng", "geoSource"];
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    const v = form.get(k);
    if (typeof v === "string" && v !== "") out[k] = v;
  }
  out.lat = Number(out.lat);
  out.lng = Number(out.lng);
  if (!out.geoSource) out.geoSource = "MAP";
  return out;
}

export async function POST(req: NextRequest) {
  const ctype = req.headers.get("content-type") || "";
  const isMultipart = ctype.includes("multipart/form-data");

  let data: Record<string, unknown>;
  let photoFiles: File[] = [];
  let preuploadedUrls: string[] = [];

  if (isMultipart) {
    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      return NextResponse.json({ error: "Expected multipart/form-data." }, { status: 400 });
    }
    data = fieldsFromForm(form);
    photoFiles = form.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0);
    if (photoFiles.length > SIGNUP_PHOTOS_MAX) {
      return NextResponse.json({ error: `You can attach up to ${SIGNUP_PHOTOS_MAX} store photos.` }, { status: 400 });
    }
  } else {
    const raw = await req.json().catch(() => ({}));
    data = raw;
    if (Array.isArray(raw?.storePhotos)) preuploadedUrls = raw.storePhotos.filter((v: unknown): v is string => typeof v === "string").slice(0, SIGNUP_PHOTOS_MAX);
  }

  const parsed = baseSchema.safeParse(data);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid data" }, { status: 400 });
  }
  const d = parsed.data;

  // Photo guardrails BEFORE any Cloudinary/DB work — per-IP throttle (signup with
  // uploads is free to call but must not become an anonymous image dump)
  if (photoFiles.length > 0 && !rateLimit(`reg-photo:${clientIp(req)}`, { limit: 12, windowMs: 60 * 60 * 1000 })) {
    return NextResponse.json({ error: "Too many signup attempts with photos from this network. Try again later." }, { status: 429 });
  }
  for (const f of photoFiles) {
    const err = photoFileError(f);
    if (err) return NextResponse.json({ error: err }, { status: 400 });
  }

  const exists = await db.customer.findUnique({ where: { phone: d.phone } });
  if (exists) return NextResponse.json({ error: "This phone number is already registered. Please login." }, { status: 409 });

  // Collect photo URLs — server-side uploads (multipart) or validated pre-uploaded URLs (JSON).
  // PHOTOS ARE OPTIONAL: a Cloudinary hiccup must never block the signup itself —
  // the account is still created and the buyer can add photos later from My Account.
  const photoUrls: string[] = [];
  let photoWarning = "";
  if (photoFiles.length > 0) {
    try {
      for (const f of photoFiles) {
        const res = await uploadImageToCloudinary(f, CUSTOMER_PHOTOS_FOLDER);
        photoUrls.push(res.url);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Store photo upload failed";
      photoWarning = photoUrls.length
        ? `Account created, but ${photoFiles.length - photoUrls.length} photo(s) could not be uploaded — you can add them later from My Account.`
        : `Account created, but the store photos could not be uploaded right now — you can add them later from My Account. (${msg})`;
    }
  }
  for (const u of preuploadedUrls) {
    if (isOwnCustomerPhotoUrl(u) && !photoUrls.includes(u)) photoUrls.push(u);
    if (photoUrls.length >= SIGNUP_PHOTOS_MAX) break;
  }

  const customer = await db.customer.create({
    data: {
      name: d.name,
      shopName: d.shopName,
      phone: d.phone,
      email: d.email || "",
      password: sha(d.password),
      customerType: d.customerType,
      tier: "tier4", // assigned by admin at approval — never self-selected
      gstin: d.gstin || "",
      city: d.city || "",
      pincode: d.pincode || "",
      address: d.address || "",
      lat: d.lat,
      lng: d.lng,
      geoSource: d.geoSource,
      geoUpdatedAt: new Date(),
      // omit when empty — signups without photos never touch the column, so the
      // deploy→schema-sync window can't break plain registrations
      ...(photoUrls.length > 0 ? { storePhotos: JSON.stringify(photoUrls) } : {}),
      status: "PENDING",
      source: "WEB",
      creditLimit: 0, // assigned by admin at approval
    },
  });
  return NextResponse.json({
    ok: true,
    message: "Account created! It will open as soon as the DMK Mart team verifies your business — you'll get a WhatsApp message once approved.",
    customer: { id: customer.id, name: customer.name, customerType: customer.customerType, status: customer.status },
    photos: photoUrls.length,
    ...(photoWarning ? { warning: photoWarning } : {}),
  });
}
