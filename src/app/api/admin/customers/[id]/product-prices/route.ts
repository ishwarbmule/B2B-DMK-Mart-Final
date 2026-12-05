/**
 * /api/admin/customers/[id]/product-prices — PER-CUSTOMER PRICE AUTHORITY.
 * The admin pins a pickup and/or delivery price of a SPECIFIC product for a
 * SPECIFIC customer; that customer then sees (and is billed) exactly those
 * prices — they beat the tier column, the delivery-rate column and deals.
 *   GET    → all pinned rows for this customer (+ product name/sku/tier columns)
 *   PUT    → body { productId, pickupPrice?, deliveryPrice? } — upsert; a number
 *            > 0 pins that rate, null/absent/0 clears it; BOTH cleared → row deleted
 *   DELETE → ?productId=… removes the pin entirely
 * Auth: admin bearer (requireAdmin).
 */
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireAdmin, jsonError } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? parseFloat(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const unauthorized = requireAdmin(req);
  if (unauthorized) return unauthorized;
  const { id } = await ctx.params;
  const customer = await db.customer.findUnique({ where: { id }, select: { id: true, name: true, shopName: true, tier: true } });
  if (!customer) return jsonError("Customer not found", 404);
  const rows = await db.customerProductPrice.findMany({
    where: { customerId: id },
    include: { product: { select: { name: true, sku: true, dealerPrice: true, tier1: true, tier2: true, tier3: true, tier4: true, tier5: true, deliveryRate: true } } },
    orderBy: { createdAt: "desc" },
  });
  return NextResponse.json({ ok: true, customer, rows });
}

export async function PUT(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const unauthorized = requireAdmin(req);
  if (unauthorized) return unauthorized;
  const { id } = await ctx.params;
  try {
    const body = (await req.json()) as { productId?: string; pickupPrice?: unknown; deliveryPrice?: unknown };
    const productId = String(body.productId ?? "");
    if (!productId) return jsonError("Missing productId");
    const product = await db.product.findUnique({ where: { id: productId }, select: { id: true } });
    if (!product) return jsonError("Product not found", 404);
    const customer = await db.customer.findUnique({ where: { id }, select: { id: true } });
    if (!customer) return jsonError("Customer not found", 404);

    const pickupPrice = num(body.pickupPrice);
    const deliveryPrice = num(body.deliveryPrice);
    if (!pickupPrice && !deliveryPrice) {
      // both cleared → the pin itself is gone
      await db.customerProductPrice.deleteMany({ where: { customerId: id, productId } });
      return NextResponse.json({ ok: true, deleted: true });
    }
    const row = await db.customerProductPrice.upsert({
      where: { customerId_productId: { customerId: id, productId } },
      create: { customerId: id, productId, pickupPrice, deliveryPrice },
      update: { pickupPrice, deliveryPrice },
    });
    try {
      await db.activityLog.create({ data: { action: "UPDATE", entity: "customer-pricing", detail: `Per-customer price pinned (customer ${id}, product ${productId})`, user: "Super Admin" } });
    } catch { /* non-blocking */ }
    return NextResponse.json({ ok: true, row });
  } catch (e) {
    return jsonError(e instanceof Error ? e.message.slice(0, 300) : "Save failed", 400);
  }
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const unauthorized = requireAdmin(req);
  if (unauthorized) return unauthorized;
  const { id } = await ctx.params;
  const productId = req.nextUrl.searchParams.get("productId");
  if (!productId) return jsonError("Missing productId");
  await db.customerProductPrice.deleteMany({ where: { customerId: id, productId } });
  return NextResponse.json({ ok: true });
}
