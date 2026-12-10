/**
 * /api/salesteam/orders — the salesperson ordering system (portal: /salesteam).
 *   POST — place an order for a retailer/shop the salesperson is visiting:
 *          customer details (find-or-create by phone) + product lines, verified in
 *          the panel before confirming. The order lands in the admin Orders section
 *          with the salesperson's name and is routed to the nearest serving warehouse.
 *   GET  — the salesperson's own order book (orders they brought to the business).
 * Auth: SLS staff token (lib/staff-auth.ts).
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { staffIdentity } from "@/lib/staff-auth";
import { piecesForUnit, unitPriceForLine, round2, isFulfillment, customerRuleSwap, type Fulfillment } from "@/lib/pricing";

export const dynamic = "force-dynamic";

const lineSchema = z.object({
  id: z.string(),
  unitType: z.enum(["SINGLE", "PACK", "BULK"]),
  qty: z.number().positive(),
});

const orderSchema = z.object({
  customerName: z.string().min(2),
  phone: z.string().regex(/^[6-9]\d{9}$/),
  shopName: z.string().optional().or(z.literal("")),
  gstin: z.string().optional().or(z.literal("")),
  addressLine: z.string().min(6),
  city: z.string().min(2),
  pincode: z.string().regex(/^\d{6}$/),
  customerType: z.enum(["RETAILER", "WHOLESALE", "SEMI_WHOLESALE", "DISTRIBUTOR"]).optional(),
  fulfillment: z.enum(["PICKUP", "DELIVERY"]).optional(),
  pickupWarehouseId: z.string().optional().or(z.literal("")),
  paymentMethod: z.enum(["UPI", "CARD", "COD", "CREDIT"]).optional(),
  note: z.string().optional().or(z.literal("")),
  // store location pin (N3) — same options as the customer create form
  lat: z.number().optional(),
  lng: z.number().optional(),
  geoSource: z.enum(["MAP", "GPS", "SALESTEAM", "ADMIN"]).optional(),
  items: z.array(lineSchema).min(1),
});

async function salespersonFromReq(req: NextRequest): Promise<{ id: string; name: string; warehouseId: string } | null> {
  const identity = await staffIdentity(req);
  if (!identity || identity.role !== "salesperson") return null;
  return { id: identity.salesPersonId, name: identity.name, warehouseId: identity.warehouseId || "" };
}

/**
 * Serving warehouse — the admin-assigned godown ALWAYS wins when set (the salesperson
 * books orders for exactly that warehouse, pickup or delivery). Without an assignment
 * the legacy routing applies (chosen pickup warehouse / nearest-by-city / default).
 */
async function resolveWarehouse(fulfillment: Fulfillment, pickupWarehouseId: string, city: string, assignedWhId: string) {
  if (assignedWhId) {
    const wh = await db.warehouse.findFirst({ where: { id: assignedWhId, active: true } });
    if (wh) return { id: wh.id, name: wh.name };
    // assigned godown missing/inactive — fall through to legacy routing rather than block the visit
  }
  if (fulfillment === "PICKUP") {
    const wh = pickupWarehouseId
      ? await db.warehouse.findFirst({ where: { id: pickupWarehouseId, active: true } })
      : null;
    if (!wh) return null;
    return { id: wh.id, name: wh.name };
  }
  const warehouses = await db.warehouse.findMany({ where: { active: true }, orderBy: [{ isDefault: "desc" }, { sortOrder: "asc" }] });
  const c = (city || "").trim().toLowerCase();
  const byCity = c ? warehouses.find((w) => (w.city || "").trim().toLowerCase() === c) : undefined;
  const chosen = byCity ?? warehouses.find((w) => w.isDefault) ?? warehouses[0];
  return chosen ? { id: chosen.id, name: chosen.name } : null;
}

export async function POST(req: NextRequest) {
  const sp = await salespersonFromReq(req);
  if (!sp) return NextResponse.json({ error: "Salesperson login required" }, { status: 401 });

  try {
    const parsed = orderSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid order data", issues: parsed.error.issues.map((i) => i.message) }, { status: 400 });
    }
    const d = parsed.data;
    const fulfillment: Fulfillment = isFulfillment(d.fulfillment) ? d.fulfillment : "DELIVERY";

    // customer — find by phone, else create the shop on the spot (createdBy = salesperson)
    let cust = await db.customer.findUnique({ where: { phone: d.phone } });
    if (!cust) {
      cust = await db.customer.create({
        data: {
          name: d.customerName,
          shopName: d.shopName || "",
          phone: d.phone,
          gstin: d.gstin || "",
          address: d.addressLine,
          city: d.city,
          pincode: d.pincode,
          customerType: d.customerType || "RETAILER",
          tier: "tier2",
          status: "PENDING",
          source: "WEB",
          createdBy: sp.name,
          ...(typeof d.lat === "number" && typeof d.lng === "number"
            ? { lat: d.lat, lng: d.lng, geoSource: d.geoSource || "SALESTEAM", geoUpdatedAt: new Date() }
            : {}),
        },
      });
    } else if (typeof d.lat === "number" && typeof d.lng === "number" && !cust.lat) {
      // existing shop visited on the road without a pin yet — record it (never overrides an admin pin)
      const found_cust = cust;
      cust = await db.customer.update({
        where: { id: found_cust.id },
        data: { lat: d.lat, lng: d.lng, geoSource: d.geoSource || "SALESTEAM", geoUpdatedAt: new Date() },
      }).catch(() => found_cust);
    }

    // products + tier pricing (same engine as web checkout)
    const priceTier = cust.status === "APPROVED" ? cust.tier : "tier2"; // logged-in B2B baseline
    // CUSTOMER-WIDE PRICE AUTHORITY — the admin may point this buyer's pickup
    // and/or delivery pricing at a different column for ALL brands & products
    // ("" = the owner's default two-rule pricing). Guarded fetch: a pre-
    // schema-sync window (columns missing) degrades to the default rules.
    let custPickupSource = "";
    let custDeliverySource = "";
    try {
      const src = await db.customer.findUnique({
        where: { id: cust.id },
        select: { pickupSource: true, deliverySource: true },
      });
      custPickupSource = src?.pickupSource || "";
      custDeliverySource = src?.deliverySource || "";
    } catch { /* pre-schema-sync window → default rules */ }
    const ids = d.items.map((i) => i.id);
    const products = await db.product.findMany({ where: { id: { in: ids }, active: true } });
    const map = new Map(products.map((p) => [p.id, p]));
    // PER-CUSTOMER PRICE AUTHORITY — admin-pinned pickup/delivery prices beat the engine
    const priceOverrideMap = new Map<string, { pickup: number | null; delivery: number | null }>();
    try {
      const orows = await db.customerProductPrice.findMany({
        where: { customerId: cust.id, productId: { in: ids } },
        select: { productId: true, pickupPrice: true, deliveryPrice: true },
      });
      for (const o of orows) priceOverrideMap.set(o.productId, { pickup: o.pickupPrice, delivery: o.deliveryPrice });
    } catch { /* table not synced yet → no overrides */ }

    const lines: Array<{
      productId: string; sku: string; name: string; image: string; unitType: string; packQty: number;
      qty: number; pieces: number; unitPrice: number; gst: number; hsn: string; total: number; discount: number; barcode: string;
    }> = [];
    for (const it of d.items) {
      const p = map.get(it.id);
      if (!p) continue;
      const ppu = piecesForUnit(it.unitType, p.packQty, p.piecesPerBox);
      // OWNER RULES (lib/pricing.ts): PICKUP → the buyer's own tier column ·
      // DELIVERY → the product's FIXED delivery-rate column (never changes with tier)
      // — then the CUSTOMER-WIDE rule (all brands & products) if the admin set one,
      // then the per-product pin for THIS buyer (final authority on top).
      const rule = customerRuleSwap(p, priceTier, custPickupSource, custDeliverySource);
      const ruled = rule.tierColumn || rule.deliveryRate
        ? {
            ...p,
            ...(rule.tierColumn ? { [priceTier]: rule.tierColumn } : {}),
            ...(rule.deliveryRate ? { deliveryRate: rule.deliveryRate } : {}),
          }
        : p;
      const ov = priceOverrideMap.get(it.id);
      const pp = ov
        ? { ...ruled, [priceTier]: ov.pickup ?? (ruled as unknown as Record<string, number>)[priceTier], deliveryRate: ov.delivery ?? ruled.deliveryRate }
        : ruled;
      let unitPrice = unitPriceForLine(pp, priceTier, it.unitType, fulfillment);
      // the admin's per-customer pin is FINAL — beats tiers and deals (per-piece × unit pieces)
      const ovPiece = fulfillment === "PICKUP" ? ov?.pickup : ov?.delivery;
      if (ovPiece && ovPiece > 0) unitPrice = ovPiece * ppu;
      // FREE-GOODS GUARD — a line with no price anywhere must never be billed (₹0 order)
      if (unitPrice <= 0) continue;
      lines.push({
        productId: p.id, sku: p.sku, name: p.name, image: p.image, unitType: it.unitType,
        packQty: ppu, qty: it.qty, pieces: it.qty * ppu, unitPrice, gst: p.gst, hsn: p.hsn,
        total: round2(unitPrice * it.qty), discount: 0,
        barcode: `${p.sku}-${it.unitType === "SINGLE" ? "S" : it.unitType === "PACK" ? "P" : "B"}${ppu}`,
      });
    }
    if (!lines.length) return NextResponse.json({ error: "No valid items in order" }, { status: 400 });

    const itemTotal = round2(lines.reduce((s, l) => s + l.total, 0));
    const totalPieces = lines.reduce((s, l) => s + l.pieces, 0);

    // slab discount — identical slabs to web checkout
    let slabPct = 0;
    if (itemTotal >= 100000) slabPct = 10;
    else if (itemTotal >= 50000) slabPct = 7;
    else if (itemTotal >= 25000) slabPct = 4;
    else if (itemTotal >= 5000) slabPct = 2;
    const slabDisc = round2((itemTotal * slabPct) / 100);
    const discount = slabDisc;

    const serving = await resolveWarehouse(fulfillment, d.pickupWarehouseId || "", d.city, sp.warehouseId);
    if (!serving) return NextResponse.json({ error: "Choose a pickup warehouse" }, { status: 400 });

    const deliveryFee = fulfillment === "PICKUP" ? 0 : 250;
    const grandTotal = round2(itemTotal - discount + deliveryFee);
    const invoiceNo = `DMK/2026-27/EST/${2001 + (await db.order.count())}`; // EST — this site issues estimates, not invoices
    const otp = String(1000 + Math.floor(Math.random() * 9000));
    const paymentMethod = d.paymentMethod || "COD";

    const order = await db.order.create({
      data: {
        invoiceNo, otp, otpSentAt: new Date(),
        totalUnits: Math.round(totalPieces),
        itemTotal, gstAmount: 0, deliveryFee, discount, grandTotal,
        couponCode: "", offerId: "",
        customerId: cust.id,
        customerName: d.customerName,
        customerType: cust.status === "APPROVED" ? cust.customerType : (d.customerType || "RETAILER"),
        priceTier,
        phone: d.phone,
        email: cust.email || "",
        addressLine: fulfillment === "PICKUP" ? `Warehouse pickup — ${serving.name}` : d.addressLine,
        city: fulfillment === "PICKUP" ? "" : d.city,
        pincode: fulfillment === "PICKUP" ? "" : d.pincode,
        fulfillment,
        pickupWarehouseId: fulfillment === "PICKUP" ? serving.id : "",
        pickupWarehouseName: fulfillment === "PICKUP" ? serving.name : "",
        warehouseId: serving.id,
        warehouseName: serving.name,
        slot: "Sales team booking",
        paymentMethod,
        paymentStatus: paymentMethod === "CREDIT" ? "PENDING" : "PENDING",
        waOptIn: false,
        status: "PENDING",
        source: "SALESTEAM",
        salesPerson: sp.name,
        note: d.note || "",
      },
    });
    for (const l of lines) {
      await db.orderItem.create({ data: { ...l, orderId: order.id } });
    }

    await db.customer.update({ where: { id: cust.id }, data: { orders: { increment: 1 }, totalSpent: { increment: grandTotal } } }).catch(() => {});
    await db.activityLog.create({
      data: { action: "CREATE", entity: "order", entityId: order.id, detail: `Sales-team order ${invoiceNo} placed by ${sp.name} for ${d.customerName} (${d.phone}) — ₹${grandTotal} — warehouse ${serving.name}` },
    });

    return NextResponse.json({
      ok: true, orderId: order.id, invoiceNo,
      customer: { id: cust.id, name: cust.name, created: cust.createdAt === undefined },
      bill: { itemTotal, slabPct, slabDisc, deliveryFee, grandTotal, totalPieces, priceTier, fulfillment, warehouseName: serving.name },
    });
  } catch (e) {
    console.error("[salesteam/orders] failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Failed to place the order" }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  const sp = await salespersonFromReq(req);
  if (!sp) return NextResponse.json({ error: "Salesperson login required" }, { status: 401 });

  const limit = Math.min(100, Math.max(1, parseInt(req.nextUrl.searchParams.get("limit") || "50")));
  const orders = await db.order.findMany({
    where: { salesPerson: sp.name },
    orderBy: { createdAt: "desc" },
    take: limit,
    include: { items: true },
  });
  const brought = orders.reduce((s, o) => s + o.grandTotal, 0);
  return NextResponse.json({ orders, summary: { count: orders.length, brought: Math.round(brought) } });
}
