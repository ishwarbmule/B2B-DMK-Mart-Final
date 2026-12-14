/**
 * /api/admin/customers/[id]/store-photos — the admin manages a buyer's shop
 * photos from Customer Management (view · upload · remove). Same Cloudinary
 * folder as the buyer's own uploads: `dmk-mart/customers/`.
 *   GET    → { photos: string[] }
 *   POST   multipart/form-data (`photos` file entries, image/*, ≤ 8 MB each)
 *          → uploads + appends, hard cap 12 → { photos }
 *   DELETE body { url } — removes from the list (+ best-effort Cloudinary delete)
 *          → { photos }
 * Auth: admin bearer (requireAdmin).
 */
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireAdmin, jsonError } from "@/lib/admin-auth";
import {
  CUSTOMER_PHOTOS_FOLDER, CUSTOMER_PHOTOS_MAX, destroyImageFromCloudinary,
  isOwnCustomerPhotoUrl, parseStorePhotos, photoFileError, uploadImageToCloudinary,
} from "@/lib/cloudinary";

export const dynamic = "force-dynamic";

async function loadCustomer(id: string) {
  return db.customer.findUnique({
    where: { id },
    select: { id: true, name: true, shopName: true, storePhotos: true },
  });
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const unauthorized = requireAdmin(req);
  if (unauthorized) return unauthorized;
  const { id } = await ctx.params;
  const customer = await loadCustomer(id);
  if (!customer) return jsonError("Customer not found", 404);
  return NextResponse.json({ photos: parseStorePhotos(customer.storePhotos) });
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const unauthorized = requireAdmin(req);
  if (unauthorized) return unauthorized;
  const { id } = await ctx.params;
  const customer = await loadCustomer(id);
  if (!customer) return jsonError("Customer not found", 404);

  const existing = parseStorePhotos(customer.storePhotos);

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return jsonError("Expected multipart/form-data with `photos` files.", 400);
  }
  const files = form.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length === 0) return jsonError("Pick at least one photo.", 400);
  if (existing.length + files.length > CUSTOMER_PHOTOS_MAX) {
    return jsonError(`This customer can store up to ${CUSTOMER_PHOTOS_MAX} photos — remove some first.`, 400);
  }
  for (const f of files) {
    const err = photoFileError(f);
    if (err) return jsonError(err, 400);
  }

  const added: string[] = [];
  try {
    for (const f of files) {
      const res = await uploadImageToCloudinary(f, CUSTOMER_PHOTOS_FOLDER);
      added.push(res.url);
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Upload failed";
    return jsonError(added.length ? `Partially uploaded: ${msg}` : msg, 502);
  }

  const photos = [...existing, ...added].slice(0, CUSTOMER_PHOTOS_MAX);
  await db.customer.update({ where: { id: customer.id }, data: { storePhotos: JSON.stringify(photos) } });
  await db.activityLog.create({
    data: { action: "UPLOAD", entity: "customer-store-photo", entityId: customer.id, detail: `Admin added ${added.length} store photo(s) for ${customer.shopName || customer.name}`, user: "Super Admin" },
  }).catch(() => {});
  return NextResponse.json({ photos, uploaded: added.length });
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const unauthorized = requireAdmin(req);
  if (unauthorized) return unauthorized;
  const { id } = await ctx.params;
  const customer = await loadCustomer(id);
  if (!customer) return jsonError("Customer not found", 404);

  const { url } = await req.json().catch(() => ({ url: "" }));
  if (typeof url !== "string" || !url) return jsonError("Missing photo url", 400);

  const existing = parseStorePhotos(customer.storePhotos);
  if (!existing.includes(url)) return jsonError("That photo is not on the customer's list", 404);
  const photos = existing.filter((p) => p !== url);
  await db.customer.update({ where: { id: customer.id }, data: { storePhotos: JSON.stringify(photos) } });
  if (isOwnCustomerPhotoUrl(url)) void destroyImageFromCloudinary(url);
  await db.activityLog.create({
    data: { action: "DELETE", entity: "customer-store-photo", entityId: customer.id, detail: `Admin removed a store photo for ${customer.shopName || customer.name}`, user: "Super Admin" },
  }).catch(() => {});
  return NextResponse.json({ photos });
}
