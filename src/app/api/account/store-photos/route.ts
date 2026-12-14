/**
 * /api/account/store-photos — the signed-in buyer manages photos of their shop
 * (My Account → Store Photos). Files go to the site's Cloudinary account,
 * folder `dmk-mart/customers/`.
 *   GET    → { photos: string[] }
 *   POST   multipart/form-data (`photos` file entries, image/*, ≤ 8 MB each)
 *          → uploads + appends, hard cap 12 → { photos }
 *   DELETE body { url } — removes the photo from the customer's list and
 *          best-effort deletes it from Cloudinary → { photos }
 * Auth: customer (x-customer-token header or dmk_sess cookie).
 */
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { customerFromReq } from "@/lib/customer-auth";
import { rateLimit } from "@/lib/rate-limit";
import {
  CUSTOMER_PHOTOS_FOLDER, CUSTOMER_PHOTOS_MAX, destroyImageFromCloudinary,
  isOwnCustomerPhotoUrl, parseStorePhotos, photoFileError, uploadImageToCloudinary,
} from "@/lib/cloudinary";

export const dynamic = "force-dynamic";

async function currentCustomer(req: NextRequest) {
  const customerId = customerFromReq(req);
  if (!customerId) return null;
  const customer = await db.customer.findUnique({
    where: { id: customerId },
    select: { id: true, status: true, storePhotos: true },
  });
  if (!customer || customer.status === "SUSPENDED") return null;
  return customer;
}

export async function GET(req: NextRequest) {
  const customer = await currentCustomer(req);
  if (!customer) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  return NextResponse.json({ photos: parseStorePhotos(customer.storePhotos) });
}

export async function POST(req: NextRequest) {
  const customer = await currentCustomer(req);
  if (!customer) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const existing = parseStorePhotos(customer.storePhotos);

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "Expected multipart/form-data with `photos` files." }, { status: 400 });
  }
  const files = form.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length === 0) return NextResponse.json({ error: "Pick at least one photo." }, { status: 400 });
  if (existing.length + files.length > CUSTOMER_PHOTOS_MAX) {
    return NextResponse.json({ error: `You can store up to ${CUSTOMER_PHOTOS_MAX} photos — remove some first.` }, { status: 400 });
  }
  // throttle: 30 uploads per account per hour (per-instance guard)
  if (!rateLimit(`store-photo:${customer.id}`, { limit: 30, windowMs: 60 * 60 * 1000 })) {
    return NextResponse.json({ error: "Too many uploads — try again in a while." }, { status: 429 });
  }
  for (const f of files) {
    const err = photoFileError(f);
    if (err) return NextResponse.json({ error: err }, { status: 400 });
  }

  const added: string[] = [];
  try {
    for (const f of files) {
      const res = await uploadImageToCloudinary(f, CUSTOMER_PHOTOS_FOLDER);
      added.push(res.url);
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Upload failed";
    return NextResponse.json({ error: added.length ? `Partially uploaded: ${msg}` : msg }, { status: 502 });
  }

  const photos = [...existing, ...added].slice(0, CUSTOMER_PHOTOS_MAX);
  await db.customer.update({ where: { id: customer.id }, data: { storePhotos: JSON.stringify(photos) } });
  return NextResponse.json({ photos, uploaded: added.length });
}

export async function DELETE(req: NextRequest) {
  const customer = await currentCustomer(req);
  if (!customer) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const { url } = await req.json().catch(() => ({ url: "" }));
  if (typeof url !== "string" || !url) return NextResponse.json({ error: "Missing photo url" }, { status: 400 });

  const existing = parseStorePhotos(customer.storePhotos);
  if (!existing.includes(url)) return NextResponse.json({ error: "That photo is not on your list" }, { status: 404 });
  // only our own Cloudinary customer-folder URLs may ever be deleted from the cloud
  const photos = existing.filter((p) => p !== url);
  await db.customer.update({ where: { id: customer.id }, data: { storePhotos: JSON.stringify(photos) } });
  if (isOwnCustomerPhotoUrl(url)) void destroyImageFromCloudinary(url);
  return NextResponse.json({ photos });
}
