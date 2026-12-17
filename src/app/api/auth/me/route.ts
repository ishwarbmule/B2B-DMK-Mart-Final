/** GET  /api/auth/me — current customer session (via x-customer-token header).
 *  Also returns the nearest warehouse for the buyer's profile location.
 *  Recent orders are redacted until the admin confirms them (no bill before confirmation).
 *  PATCH /api/auth/me — customer updates their own profile: name, shopName, email,
 *  gstin, address, city, pincode (location drives the nearest-warehouse catalog).
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { customerFromReq, isHttpsReq } from "@/lib/customer-auth";
import { rankWarehousesForBuyer } from "@/lib/geo";
import { parseStorePhotos } from "@/lib/cloudinary";
import { missingProfileFields, isProfileComplete } from "@/lib/profile";

export const dynamic = "force-dynamic";

/** Re-issue the storefront-gate cookie (dmk_sess) on EVERY successful /me call.
 *  The page gate (proxy.ts) trusts ONLY that httpOnly cookie while the login token
 *  lives in localStorage — without this happy-path refresh the 30-day cookie dies
 *  while the token lives on, and every gated page bounced the buyer to /login
 *  (the "already logged in but asked to sign in again" bug). */
function withFreshGateCookie(res: NextResponse, token: string, req: NextRequest): NextResponse {
  if (token) {
    res.cookies.set("dmk_sess", token, {
      httpOnly: true, sameSite: "lax", secure: isHttpsReq(req),
      path: "/", maxAge: 60 * 60 * 24 * 30,
    });
  }
  return res;
}

export async function GET(req: NextRequest) {
  const token = req.headers.get("x-customer-token") || "";
  const customerId = customerFromReq(req);
  if (!customerId) return NextResponse.json({ customer: null }, { status: 401 });
  // Explicit select + guarded fetch — the CUSTOMER-WIDE pricing-rule columns
  // (pickupSource/deliverySource) may not exist in the DB during the deploy→
  // schema-sync window; /me powers every gated page, so it must never 500 on
  // them (fallback: both rates visible, the owner's default).
  type MeCustomer = {
    id: string; name: string; shopName: string; phone: string; email: string | null;
    customerType: string; tier: string; status: string; city: string; pincode: string;
    gstin: string | null; address: string | null; orders: number; totalSpent: number;
    mustChangePassword: boolean;
    pickupSource?: string; deliverySource?: string;
    storePhotos?: string;
    lat?: number | null; lng?: number | null; geoSource?: string;
  };
  const ME_FIELDS = {
    id: true, name: true, shopName: true, phone: true, email: true, customerType: true,
    tier: true, status: true, city: true, pincode: true, gstin: true, address: true,
    orders: true, totalSpent: true, mustChangePassword: true,
  } as const;
  let customer: MeCustomer | null = null;
  let pickupHidden = false;
  let deliveryHidden = false;
  let storePhotos: string[] = [];
  try {
    customer = await db.customer.findUnique({
      where: { id: customerId },
      select: { ...ME_FIELDS, pickupSource: true, deliverySource: true, storePhotos: true, lat: true, lng: true, geoSource: true },
    });
    pickupHidden = customer?.pickupSource === "hidden";
    deliveryHidden = customer?.deliverySource === "hidden";
    storePhotos = parseStorePhotos(customer?.storePhotos);
  } catch {
    customer = await db.customer.findUnique({ where: { id: customerId }, select: ME_FIELDS });
  }
  if (!customer) return NextResponse.json({ customer: null }, { status: 401 });

  // PROFILE COMPLETION — the owner rule: buyers finish their profile (store
  // location pin + store photos + identity) before they can purchase. The
  // cart/checkout gates and the account-page checklist read these two fields;
  // POST /api/orders enforces the same list server-side.
  const missingProfile = missingProfileFields({
    name: customer.name, shopName: customer.shopName, email: customer.email,
    gstin: customer.gstin, address: customer.address, city: customer.city,
    pincode: customer.pincode, lat: customer.lat ?? null, lng: customer.lng ?? null,
    storePhotos,
  });
  const profileComplete = isProfileComplete(customer);

  const warehouses = await db.warehouse.findMany({
    where: { active: true },
    orderBy: [{ isDefault: "desc" }, { sortOrder: "asc" }],
    select: { id: true, name: true, code: true, city: true, address: true, phone: true, isDefault: true, sortOrder: true, nearbyCities: true },
  });
  // buyer ranking: the ADMIN-CONFIGURED nearby-cities godown sorts first, then
  // city/pincode score — so the chooser badges the right "home" warehouse
  const ranked = rankWarehousesForBuyer(warehouses, customer.city, customer.pincode);
  const nearest = ranked[0] ?? null;

  // OWNER RULE: unconfirmed orders are invisible to the customer — the account
  // page lists only orders the admin finally confirmed, total amount only.
  const orders = await db.order.findMany({
    where: { customerId, confirmedAt: { not: null } }, orderBy: { createdAt: "desc" }, take: 10, include: { items: true },
  });
  // confirmed orders → ONLY the grand total (no itemised list, no breakdown)
  const safeOrders = orders.map((o) => ({
    ...o,
    itemTotal: 0, deliveryFee: 0, discount: 0, gstAmount: 0, totalSavings: 0,
    items: [],
    itemCount: o.items.length,
  }));
  return withFreshGateCookie(NextResponse.json({
    customer: {
      id: customer.id, name: customer.name, shopName: customer.shopName, phone: customer.phone,
      email: customer.email, customerType: customer.customerType, tier: customer.tier,
      status: customer.status, city: customer.city, pincode: customer.pincode, gstin: customer.gstin,
      address: customer.address, orders: customer.orders, totalSpent: customer.totalSpent,
      mustChangePassword: customer.mustChangePassword,
      // CUSTOMER-WIDE PRICE AUTHORITY — the admin can switch an entire rate OFF for
      // this buyer ("no pickup pricing showing" / "no delivery pricing showing").
      // Cart + checkout read these booleans to hide the fulfillment option and the
      // cart drawer auto-falls-back to the rate this buyer CAN see.
      pickupHidden,
      deliveryHidden,
      // STORE PHOTOS — Cloudinary URLs of the buyer's shop (My Account card)
      storePhotos,
      // STORE LOCATION PIN — present when the buyer (or admin) dropped one
      lat: customer.lat ?? null,
      lng: customer.lng ?? null,
      geoSource: customer.geoSource ?? "",
      // PROFILE GATE — missing-field LABELS + boolean for the buy gates.
      // Labels only (strings) — /api/orders, the account checklist and the cart
      // drawer all expect strings; raw {key,label} objects crash the account
      // page ("Objects are not valid as a React child").
      profileComplete,
      missingProfile: missingProfile.map((m) => m.label),
    },
    nearestWarehouse: nearest
      ? { id: nearest.id, name: nearest.name, city: nearest.city, address: nearest.address, phone: nearest.phone, isDefault: nearest.isDefault }
      : null,
    warehouses: ranked.map((w) => ({ id: w.id, name: w.name, city: w.city, address: w.address, phone: w.phone, isDefault: w.isDefault })),
    recentOrders: safeOrders,
  }), token, req);
}

const patchSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  shopName: z.string().min(2).max(160).optional(),
  email: z.string().email().or(z.literal("")).optional(),
  gstin: z.string().max(20).optional(),
  address: z.string().max(500).optional(),
  city: z.string().max(80).optional(),
  pincode: z.string().regex(/^\d{6}$/).optional(),
  // STORE LOCATION — the buyer can re-pin their shop ("Use my current location"
  // on My Account). geoSource CUSTOMER marks customer-dropped pins.
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  geoSource: z.enum(["GPS", "MAP", "CUSTOMER"]).optional(),
});

export async function PATCH(req: NextRequest) {
  const customerId = customerFromReq(req);
  if (!customerId) return NextResponse.json({ error: "Please login first" }, { status: 401 });
  const parsed = patchSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid data" }, { status: 400 });
  }
  const d = parsed.data;
  const customer = await db.customer.update({
    where: { id: customerId },
    data: {
      ...(d.name !== undefined ? { name: d.name } : {}),
      ...(d.shopName !== undefined ? { shopName: d.shopName } : {}),
      ...(d.email !== undefined ? { email: d.email } : {}),
      ...(d.gstin !== undefined ? { gstin: d.gstin } : {}),
      ...(d.address !== undefined ? { address: d.address } : {}),
      ...(d.city !== undefined ? { city: d.city } : {}),
      ...(d.pincode !== undefined ? { pincode: d.pincode } : {}),
      ...(d.lat !== undefined && d.lng !== undefined
        ? { lat: d.lat, lng: d.lng, geoSource: d.geoSource ?? "CUSTOMER", geoUpdatedAt: new Date() }
        : {}),
    },
  });
  return NextResponse.json({
    ok: true,
    customer: {
      id: customer.id, name: customer.name, shopName: customer.shopName, phone: customer.phone,
      email: customer.email, customerType: customer.customerType, tier: customer.tier,
      status: customer.status, city: customer.city, pincode: customer.pincode, gstin: customer.gstin,
      address: customer.address, orders: customer.orders, totalSpent: customer.totalSpent,
    },
  });
}
