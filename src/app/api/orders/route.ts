/**
 * POST /api/orders — place a B2B order (unit-aware lines, tier pricing, coupon validation, delivery OTP).
 * Task 15 + pricing swap: fulfillment = DELIVERY (single-piece pricing) | PICKUP (pack rate from a chosen
 * warehouse, no delivery fee). LOGIN REQUIRED: unauthenticated calls are refused with 401 — guests may
 * browse and fill a cart, but only logged-in customers can place orders (owner rule).
 * No GST — DMK Mart does not charge or provide GST (gstAmount always 0).
 * GET  /api/orders?id=|phone= — order lookup.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { customerFromReq } from "@/lib/customer-auth";
import { notifyWithBaileys } from "@/lib/whatsapp";
import { getOrderPlacedMessage } from "@/lib/whatsapp-templates";
import { GUEST_TIER, customerRuleSwap, isHiddenSource, piecesForUnit, unitPriceForLine, round2, isFulfillment, type Fulfillment } from "@/lib/pricing";
import { beltOfLocation, servingWarehouseFor } from "@/lib/maharashtra";
import { missingProfileFields } from "@/lib/profile";

export const dynamic = "force-dynamic";

const lineSchema = z.object({
  id: z.string(),
  unitType: z.enum(["SINGLE", "PACK", "BULK"]),
  qty: z.number().positive(),
});

const orderSchema = z.object({
  customerName: z.string().min(2),
  phone: z.string().regex(/^[6-9]\d{9}$/),
  email: z.string().email().optional().or(z.literal("")),
  // address optional for warehouse PICKUP orders (buyer collects)
  addressLine: z.string().optional().or(z.literal("")),
  city: z.string().optional().or(z.literal("")),
  pincode: z.string().optional().or(z.literal("")),
  fulfillment: z.enum(["PICKUP", "DELIVERY"]).optional(),
  pickupWarehouseId: z.string().optional().or(z.literal("")),
  zone: z.string().optional(),
  slot: z.string().optional(),
  paymentMethod: z.enum(["UPI", "CARD", "COD", "CREDIT"]),
  // salesman picked in the cart (from the admin-managed salesperson list) — stored on the order
  salesman: z.string().max(120).optional().or(z.literal("")),
  couponCode: z.string().optional().or(z.literal("")),
  note: z.string().optional().or(z.literal("")),
  waOptIn: z.boolean().optional(),
  // TRIP CAMPAIGNS — orders placed from a trip-dispatch WhatsApp message
  source: z.string().max(40).optional().or(z.literal("")),
  erpTripId: z.string().max(120).optional().or(z.literal("")),
  items: z.array(lineSchema).min(1),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = orderSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid order data", issues: parsed.error.issues.map((i) => i.message) }, { status: 400 });
    }
    const d = parsed.data;

    // fulfillment mode — pickup orders must name an active warehouse
    const fulfillment: Fulfillment = isFulfillment(d.fulfillment) ? d.fulfillment : "DELIVERY";
    let pickupWarehouseId = "";
    let pickupWarehouseName = "";
    if (fulfillment === "PICKUP") {
      const wh = d.pickupWarehouseId
        ? await db.warehouse.findFirst({ where: { id: d.pickupWarehouseId, active: true } })
        : null;
      if (!wh) return NextResponse.json({ error: "Choose a pickup warehouse" }, { status: 400 });
      pickupWarehouseId = wh.id;
      pickupWarehouseName = wh.name;
    } else {
      // delivery orders need the full address
      if (!d.addressLine || d.addressLine.trim().length < 6) {
        return NextResponse.json({ error: "Enter the complete delivery address" }, { status: 400 });
      }
      if (!d.city || d.city.trim().length < 2) {
        return NextResponse.json({ error: "Enter the city" }, { status: 400 });
      }
      if (!d.pincode || !/^\d{6}$/.test(d.pincode)) {
        return NextResponse.json({ error: "Enter a valid 6-digit pincode" }, { status: 400 });
      }
    }

    // serving warehouse — the godown that fulfils this order:
    //   PICKUP   → the chosen pickup warehouse
    //   DELIVERY → the buyer's belt godown (Pune / Kolhar — their shop location's
    //              warehouse), else nearest by city, else the default godown
    // Order flows to admin AND this warehouse (manager panel at /warehouse).
    let servingWarehouseId = pickupWarehouseId;
    let servingWarehouseName = pickupWarehouseName;
    if (fulfillment === "DELIVERY") {
      const warehouses = await db.warehouse.findMany({ where: { active: true }, orderBy: [{ isDefault: "desc" }, { sortOrder: "asc" }] });
      const city = (d.city || "").trim().toLowerCase();
      const belt = beltOfLocation(d.city);
      const beltWh = belt ? servingWarehouseFor(warehouses, belt) : undefined;
      const byCity = city ? warehouses.find((w) => (w.city || "").trim().toLowerCase() === city) : undefined;
      const chosen = beltWh ?? byCity ?? warehouses.find((w) => w.isDefault) ?? warehouses[0];
      if (chosen) {
        servingWarehouseId = chosen.id;
        servingWarehouseName = chosen.name;
      }
    }

    // LOGIN REQUIRED to place any order — guests may browse and fill a cart, but this API
    // refuses unauthenticated calls (owner rule: login / signup first, then purchase).
    const customerId = customerFromReq(req);
    if (!customerId) {
      return NextResponse.json(
        { error: "Please login or create an account to place your order", code: "AUTH_REQUIRED" },
        { status: 401 },
      );
    }
    // Explicit select — this fetch must not read the pricing-rule columns (a
    // deploy→schema-sync window would otherwise 500 every checkout).
    let cust: { status: string; tier: string; customerType: string; name: string; shopName: string; email: string; gstin: string; address: string; city: string; pincode: string; lat: number | null; lng: number | null; storePhotos: string } | null = null;
    try {
      cust = await db.customer.findUnique({
        where: { id: customerId },
        select: {
          status: true, tier: true, customerType: true,
          name: true, shopName: true, email: true, gstin: true, address: true,
          city: true, pincode: true, lat: true, lng: true, storePhotos: true,
        },
      });
    } catch {
      // ultra-defensive: a never-schema-synced DB would 500 every checkout — degrade to no gate
      cust = await db.customer.findUnique({
        where: { id: customerId },
        select: { status: true, tier: true, customerType: true, name: true, shopName: true, email: true, gstin: true, address: true, city: true, pincode: true, lat: true, lng: true, storePhotos: true },
      }).catch(() => null);
    }
    if (!cust) {
      return NextResponse.json(
        { error: "Your session has expired — please login again", code: "AUTH_REQUIRED" },
        { status: 401 },
      );
    }
    // approval gate: a suspended or still-pending account must not be able to
    // order with an old token — the login page blocks them, so does this API
    if (cust.status === "SUSPENDED") {
      return NextResponse.json({ error: "Account suspended. Contact DMK Mart support." }, { status: 403 });
    }
    if (cust.status === "PENDING") {
      return NextResponse.json(
        { error: "Your account is awaiting admin approval — ordering opens the moment it is approved.", code: "PENDING_APPROVAL" },
        { status: 403 },
      );
    }
    // PROFILE COMPLETION GATE (owner rule) — approved buyers with an incomplete
    // profile must finish it first: store location pin, store photos, identity.
    // The same list is shown on My Account and in the cart/checkout gates.
    if (cust.status === "APPROVED") {
      const missing = missingProfileFields(cust);
      if (missing.length > 0) {
        return NextResponse.json(
          {
            error: `Complete your profile before ordering — missing: ${missing.map((m) => m.label).join(", ")}`,
            code: "PROFILE_INCOMPLETE",
            missingProfile: missing.map((m) => m.label),
          },
          { status: 403 },
        );
      }
    }
    // approved customers buy on their own slab; logged-in but not yet approved → WHOLESALE (tier2)
    const priceTier = cust.status === "APPROVED" ? cust.tier : GUEST_TIER;
    const customerType = cust.status === "APPROVED" ? cust.customerType : "GUEST";

    // CUSTOMER-WIDE PRICE AUTHORITY — the admin may point this buyer's pickup
    // and/or delivery pricing at a different column for ALL brands & products
    // ("" = the owner's default two-rule pricing). Separate guarded fetch: a
    // pre-schema-sync window (columns missing) degrades to the default rules.
    let custPickupSource = "";
    let custDeliverySource = "";
    try {
      const src = await db.customer.findUnique({
        where: { id: customerId },
        select: { pickupSource: true, deliverySource: true },
      });
      custPickupSource = src?.pickupSource || "";
      custDeliverySource = src?.deliverySource || "";
    } catch { /* pre-schema-sync window → default rules */ }

    // HIDDEN RATE MODES — the admin switched a rate OFF for this buyer ("no pickup
    // pricing showing" / "no delivery pricing showing"): the storefront hides that
    // option everywhere, and this API refuses orders in the hidden mode so a stale
    // client can never bill a price this buyer was never shown.
    if (
      (fulfillment === "PICKUP" && isHiddenSource(custPickupSource)) ||
      (fulfillment === "DELIVERY" && isHiddenSource(custDeliverySource))
    ) {
      return NextResponse.json(
        {
          error: fulfillment === "PICKUP"
            ? "Pickup ordering is not available on your account — please contact your salesman."
            : "Delivery ordering is not available on your account — please contact your salesman.",
          code: "FULFILLMENT_HIDDEN",
        },
        { status: 400 },
      );
    }

    const ids = d.items.map((i) => i.id);
    const products = await db.product.findMany({
      where: { id: { in: ids }, active: true },
      include: { brand: { select: { name: true, slug: true } } },
    });
    const map = new Map(products.map((p) => [p.id, p]));

    // PER-CUSTOMER PRICE AUTHORITY — admin-pinned pickup/delivery prices for THIS
    // buyer beat every generic rule (tier column, delivery-rate column, deals).
    const priceOverrideMap = new Map<string, { pickup: number | null; delivery: number | null }>();
    try {
      const orows = await db.customerProductPrice.findMany({
        where: { customerId, productId: { in: ids } },
        select: { productId: true, pickupPrice: true, deliveryPrice: true },
      });
      for (const o of orows) priceOverrideMap.set(o.productId, { pickup: o.pickupPrice, delivery: o.deliveryPrice });
    } catch { /* table not synced yet → no overrides */ }

    // active offers (for offer-linked pricing/badging)
    const now = new Date();
    const offers = await db.offer.findMany({
      where: { active: true, startAt: { lte: now }, endAt: { gte: now } },
    });
    const megaOffer = offers.find((o) => o.scopeType === "ALL") ?? null;

    const lines: Array<{
      productId: string; sku: string; name: string; image: string; unitType: string; packQty: number;
      qty: number; pieces: number; unitPrice: number; gst: number; hsn: string; total: number; discount: number;
      barcode: string;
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
      // deal price override (single pieces only, both fulfillment modes)
      if (p.isDeal && p.dealPrice > 0 && it.unitType === "SINGLE") unitPrice = p.dealPrice;
      // mega offer discount on eligible scope
      if (megaOffer) {
        const scopeOk =
          megaOffer.scopeType === "ALL" ||
          (megaOffer.scopeType === "BRAND" && (JSON.parse(megaOffer.scopeIds || "[]") as string[]).includes(p.brand.slug)) ||
          (megaOffer.scopeType === "PRODUCT" && (JSON.parse(megaOffer.scopeIds || "[]") as string[]).includes(p.id));
        if (scopeOk && megaOffer.discountType === "PERCENT") {
          unitPrice = Math.round(unitPrice * (1 - megaOffer.discountValue / 100) * 100) / 100;
        }
      }
      // the admin's per-customer pin is FINAL for this buyer — applied LAST so it
      // beats tiers, deals AND mega offers (per-piece × pieces in the chosen unit)
      const ovPiece = fulfillment === "PICKUP" ? ov?.pickup : ov?.delivery;
      if (ovPiece && ovPiece > 0) unitPrice = ovPiece * ppu;
      // FREE-GOODS GUARD — a line with no price anywhere (every tier column,
      // dealerPrice and deliveryRate empty, no deal price) must never be billed.
      // Buyers cannot reach these (lists + detail hide unpriced products); this
      // keeps crafted API calls from creating ₹0 orders too.
      if (unitPrice <= 0) continue;
      const total = Math.round(unitPrice * it.qty * 100) / 100;
      lines.push({
        productId: p.id, sku: p.sku, name: p.name, image: p.image, unitType: it.unitType,
        packQty: ppu, qty: it.qty, pieces: it.qty * ppu, unitPrice, gst: p.gst, hsn: p.hsn,
        total, discount: 0,
        barcode: `${p.sku}-${it.unitType === "SINGLE" ? "S" : it.unitType === "PACK" ? "P" : "B"}${ppu}`,
      });
    }
    if (!lines.length) return NextResponse.json({ error: "No valid items in order" }, { status: 400 });

    const itemTotal = Math.round(lines.reduce((s, l) => s + l.total, 0) * 100) / 100;
    const totalPieces = lines.reduce((s, l) => s + l.pieces, 0);

    // slab discount
    let slabPct = 0;
    if (itemTotal >= 100000) slabPct = 10;
    else if (itemTotal >= 50000) slabPct = 7;
    else if (itemTotal >= 25000) slabPct = 4;
    else if (itemTotal >= 5000) slabPct = 2;
    const slabDisc = Math.round(itemTotal * slabPct / 100 * 100) / 100;

    // coupon validation (with scope)
    let couponDisc = 0;
    let appliedCoupon = "";
    if (d.couponCode) {
      const c = await db.coupon.findFirst({ where: { code: d.couponCode.toUpperCase(), active: true } });
      if (c && itemTotal >= c.minOrder) {
        const withinDates = (!c.startAt || c.startAt <= now) && (!c.endAt || c.endAt >= now);
        const underLimit = c.usageLimit === 0 || c.usedCount < c.usageLimit;
        let scopeOk = true;
        if (c.scopeType !== "ALL") {
          const scopeIds = JSON.parse(c.scopeIds || "[]") as string[];
          scopeOk = lines.some((l) => {
            const p = map.get(l.productId);
            if (!p) return false;
            if (c.scopeType === "BRAND") return scopeIds.includes(p.brand.slug);
            if (c.scopeType === "PRODUCT") return scopeIds.includes(p.id);
            if (c.scopeType === "CATEGORY") return scopeIds.includes(p.endId) || scopeIds.includes(p.midId) || scopeIds.includes(p.topId);
            return false;
          });
        }
        if (withinDates && underLimit && scopeOk) {
          const raw = c.type === "PERCENT" ? itemTotal * c.value / 100 : c.value;
          couponDisc = c.maxDiscount > 0 ? Math.min(raw, c.maxDiscount) : raw;
          couponDisc = Math.round(couponDisc * 100) / 100;
          appliedCoupon = c.code;
        }
      }
    }

    const discount = Math.min(itemTotal, Math.round((slabDisc + couponDisc) * 100) / 100);
    // No GST — DMK Mart does not charge or provide GST.
    const gstAmount = 0;
    // warehouse pickup = buyer collects → no delivery fee
    const deliveryFee = fulfillment === "PICKUP" ? 0 : 250; // flat delivery charge — no free-delivery threshold
    const grandTotal = Math.round((itemTotal - discount + gstAmount + deliveryFee) * 100) / 100;
    const totalSavings = Math.round(
      lines.reduce((s, l) => {
        const p = map.get(l.productId)!;
        return s + Math.max(0, (p.mrp * l.pieces) - l.total);
      }, 0) * 100
    ) / 100;

    // OWNER RULE — this website issues ESTIMATES, not invoices: the document
    // number carries the EST segment (was INV).
    const invoiceNo = `DMK/2026-27/EST/${2001 + (await db.order.count())}`;
    const otp = String(1000 + Math.floor(Math.random() * 9000));

    const order = await db.order.create({
      data: {
        invoiceNo,
        otp,
        otpSentAt: new Date(),
        totalUnits: Math.round(totalPieces),
        itemTotal, gstAmount, deliveryFee, discount, grandTotal, totalSavings,
        couponCode: appliedCoupon,
        offerId: megaOffer?.id ?? "",
        customerId: customerId ?? "",
        customerName: d.customerName,
        customerType, priceTier,
        phone: d.phone,
        email: d.email || "",
        addressLine: fulfillment === "PICKUP" ? `Warehouse pickup — ${pickupWarehouseName}` : d.addressLine || "",
        city: fulfillment === "PICKUP" ? "" : d.city || "",
        pincode: fulfillment === "PICKUP" ? "" : d.pincode || "",
        fulfillment,
        pickupWarehouseId,
        pickupWarehouseName,
        warehouseId: servingWarehouseId,
        warehouseName: servingWarehouseName,
        zone: d.zone || "",
        slot: d.slot || "Standard dispatch",
        paymentMethod: d.paymentMethod,
        waOptIn: d.waOptIn ?? true,
        paymentStatus: d.paymentMethod === "CREDIT" ? "PENDING" : "PAID",
        status: "PENDING",
        source: d.source || "WEB", // WHATSAPP_TRIP_CAMPAIGN when placed from a trip message
        erpTripId: d.erpTripId || "",
        salesPerson: d.salesman || "",
        note: d.note || "",
      },
    });
    for (const l of lines) {
      await db.orderItem.create({ data: { ...l, orderId: order.id } });
    }

    // customer stats + coupon usage (stock is NOT touched here — buyers can order freely;
    // stock is checked & decremented by admin at order confirmation, with out-of-stock
    // lines going to the next delivery plan + buyer credit)
    if (customerId) {
      await db.customer.update({ where: { id: customerId }, data: { orders: { increment: 1 }, totalSpent: { increment: grandTotal } } }).catch(() => {});
    }
    if (appliedCoupon) {
      await db.coupon.updateMany({ where: { code: appliedCoupon }, data: { usedCount: { increment: 1 } } });
    }
    await db.activityLog.create({
      data: { action: "CREATE", entity: "order", entityId: order.id, detail: `Web order ${invoiceNo} placed by ${d.customerName} (₹${grandTotal}) — OTP ${otp} — warehouse ${servingWarehouseName || "unassigned"}` },
    });

    // Order confirmation — anti-ban varied text (free QR device first → gateway → SMS → demo).
    // Honours the checkout opt-in: customers who said no get no auto WhatsApp (admin can still send by hand).
    if (d.waOptIn !== false) {
      try {
        void notifyWithBaileys(d.phone, getOrderPlacedMessage({
          customerName: d.customerName,
          orderId: invoiceNo,
          totalAmount: grandTotal,
          itemCount: lines.length,
        }));
      } catch (e) {
        console.warn("[orders] WhatsApp confirmation skipped:", e instanceof Error ? e.message : e);
      }
    }

    return NextResponse.json({
      ok: true, orderId: order.id, invoiceNo, otp,
      bill: { itemTotal, slabPct, slabDisc, couponDisc, discount, gstAmount, deliveryFee, grandTotal, totalSavings, totalPieces, appliedCoupon, priceTier, customerType, fulfillment, pickupWarehouseName },
    });
  } catch (e) {
    console.error("[orders] place failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Failed to place order" }, { status: 500 });
  }
}

/** OWNER RULE — the customer sees NOTHING until the admin's final confirmation:
 *  · unconfirmed order → not listed at all; a bare stub (money zeroed, no lines)
 *    is returned only for order-id / phone lookups so trackers keep working
 *  · confirmed order  → ONLY the grand total — no itemised list, no line prices,
 *    no bill breakdown. Product details live on the estimate / WhatsApp PDF. */
function redactForCustomer<T extends { confirmedAt: Date | null; itemTotal: number; deliveryFee: number; discount: number; grandTotal: number; totalSavings: number; gstAmount: number; items?: unknown[] }>(order: T): T & { itemCount: number } {
  const itemCount = order.items?.length ?? 0;
  if (!order.confirmedAt) {
    return {
      ...order,
      itemTotal: 0, deliveryFee: 0, discount: 0, gstAmount: 0, grandTotal: 0, totalSavings: 0,
      items: [],
      itemCount,
    };
  }
  return { ...order, itemTotal: 0, deliveryFee: 0, discount: 0, gstAmount: 0, totalSavings: 0, items: [], itemCount };
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const id = sp.get("id");
  const phone = sp.get("phone");

  // logged-in customer's own order history (used by the My Orders page).
  // OWNER RULE: unconfirmed orders are INVISIBLE to the customer — only orders
  // the admin has finally confirmed appear here, each with its total amount only.
  if (sp.get("mine") === "1") {
    const customerId = customerFromReq(req);
    if (!customerId) return NextResponse.json({ error: "Please login first" }, { status: 401 });
    const limit = Math.min(50, Math.max(1, parseInt(sp.get("limit") || "50")));
    const orders = await db.order.findMany({
      where: { customerId, confirmedAt: { not: null } }, orderBy: { createdAt: "desc" }, take: limit, include: { items: true },
    });
    return NextResponse.json({ orders: orders.map(redactForCustomer) });
  }

  if (id) {
    const order = await db.order.findFirst({
      where: { OR: [{ id }, { invoiceNo: id }] },
      include: { items: true },
    });
    if (!order) return NextResponse.json({ error: "Order not found" }, { status: 404 });
    return NextResponse.json({ order: redactForCustomer(order) });
  }
  if (phone) {
    const orders = await db.order.findMany({ where: { phone }, orderBy: { createdAt: "desc" }, take: 20, include: { items: true } });
    return NextResponse.json({ orders: orders.map(redactForCustomer) });
  }
  const orders = await db.order.findMany({ orderBy: { createdAt: "desc" }, take: 20, include: { items: true } });
  return NextResponse.json({ orders: orders.map(redactForCustomer) });
}
