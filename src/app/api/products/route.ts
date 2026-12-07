import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { customerFromReq } from "@/lib/customer-auth";
import { rankWarehouses, warehouseForNearbyCities } from "@/lib/geo";
import { GUEST_TIER, customerRuleSwap, isHiddenSource, isTierSource, locationPriceFor } from "@/lib/pricing";
import { beltOfLocation, servingWarehouseFor } from "@/lib/maharashtra";

export const dynamic = "force-dynamic";

/** Public catalog browsing with server-side pagination for 2,200+ SKUs (brand-first).
 *  Location-aware: a logged-in customer with city/pincode on file only sees products
 *  stocked (qty > 0) at their nearest warehouse — override with ?allWarehouses=1. */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const q = sp.get("q")?.trim() || "";
  const top = sp.get("top") || "";
  const mid = sp.get("mid") || "";
  const end = sp.get("end") || "";
  const brand = sp.get("brand") || ""; // legacy brand page links
  const company = sp.get("company")?.trim() || ""; // company-based browsing (brands removed from inventory)
  const flag = sp.get("flag") || ""; // featured | hot | top | deal
  const minPrice = parseFloat(sp.get("minPrice") || "");
  const maxPrice = parseFloat(sp.get("maxPrice") || "");
  const sort = sp.get("sort") || "relevance"; // relevance | price-asc | price-desc | name-asc | new | discount
  const page = Math.max(1, parseInt(sp.get("page") || "1"));
  const limit = Math.min(60, Math.max(4, parseInt(sp.get("limit") || "24")));
  const includeInactive = sp.get("all") === "1"; // admin use

  const warehouseId = sp.get("warehouseId") || ""; // Task 15: only products stocked at this warehouse
  const allWarehouses = sp.get("allWarehouses") === "1"; // explicit escape hatch
  // SINGLE-PRODUCT FETCH (id or slug) — the product-detail page's ISR shell ships
  // raw catalog columns; it refetches THIS buyer's personalized payload (tier
  // swaps, customer-wide pricing rules, per-product pins) through the same
  // buyer filters below so the buy box and cart bill exactly what is quoted.
  const singleId = sp.get("id") || "";
  const singleSlug = sp.get("slug") || "";
  const single = Boolean(singleId || singleSlug);
  // BRAND-GROUPED SECTIONS — flag views (Ready to Dispatch / Top Selling, Hot,
  // Deals of the Day, Featured) can fetch the whole section at once so the page
  // can render clean per-company blocks (products of one brand never mix with
  // another). Bounded by the section size; hard cap 600 keeps it safe.
  const flagAll = flag !== "" && sp.get("flagAll") === "1";

  const where: Record<string, unknown> = {};
  if (!includeInactive) where.active = true;
  if (singleId) where.id = singleId;
  else if (singleSlug) where.slug = singleSlug;
  if (q) {
    // word-wise search: EVERY word must match somewhere (name/sku/barcode/brand),
    // in any order — "milk can 10" matches "MILK CAN 10 L" and "can 10 l milk"
    const tokens = q.split(/\s+/).filter(Boolean).slice(0, 6);
    if (tokens.length) {
      where.AND = tokens.map((t) => ({
        OR: [
          { name: { contains: t } },
          { sku: { contains: t } },
          { barcode: { contains: t } },
          { company: { contains: t } },
          { brand: { is: { name: { contains: t } } } },
        ],
      }));
    }
  }
  if (top) where.topId = top;
  if (mid) where.midId = mid;
  if (end) where.endId = end;
  if (company) where.company = company;
  if (brand) {
    const brandRow = await db.brand.findFirst({ where: { OR: [{ slug: brand }, { id: brand }] }, select: { id: true } });
    if (brandRow) where.brandId = brandRow.id;
  }
  if (flag === "featured") where.isFeatured = true;
  if (flag === "hot") where.isHot = true;
  if (flag === "top") where.isTop = true;
  if (flag === "deal") where.isDeal = true;

  // ── buyer identity once: tier drives BOTH the location catalog and the price filter ──
  const customerId = customerFromReq(req);
  // LOGIN-FIRST DATA GATE — the page gate (proxy.ts) blocks the pages; this is the
  // gate that protects the DATA. A logged-out visitor (stale SPA cache, direct API
  // call after logout) gets 401 — the storefront shows empty shelves, never a guest
  // catalog with prices. Admin surfaces use their own Bearer APIs, not this route.
  if (!customerId) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }
  let buyerTier = GUEST_TIER; // never actually used as guest — every caller is authenticated
  let buyerWarehouseName = "";
  let buyerCity: string | null = null;
  let visibleBrandIds: string[] = []; // admin brand authority — "[]" = every brand
  let scopedWarehouseId = ""; // the godown whose products THIS buyer browses
  // CUSTOMER-WIDE PRICE AUTHORITY — the admin may point this buyer's pickup
  // and/or delivery pricing at a different column for ALL brands & products
  // ("" = the owner's default two-rule pricing). Missing columns (pre-
  // schema-sync window) → default rules.
  let custPickupSource = "";
  let custDeliverySource = "";
  if (customerId) {
    let cust: { city: string; pincode: string; tier: string; status: string; visibleBrands: string; pickupSource: string; deliverySource: string } | null = null;
    try {
      cust = await db.customer.findUnique({
        where: { id: customerId },
        select: { city: true, pincode: true, tier: true, status: true, visibleBrands: true, pickupSource: true, deliverySource: true },
      });
    } catch {
      // pre-schema-sync window: the columns may not exist yet — degrade to unrestricted
      cust = await db.customer.findUnique({
        where: { id: customerId },
        select: { city: true, pincode: true, tier: true, status: true },
      }).then((c) => (c ? { ...c, visibleBrands: "[]", pickupSource: "", deliverySource: "" } : null));
    }
    // API-level approval gate: a suspended/pending account's old token must not
    // keep working even if the login page never let them back in
    if (cust && cust.status !== "APPROVED") {
      return NextResponse.json({ error: `Account ${cust.status.toLowerCase()} — contact DMK Mart support.` }, { status: 403 });
    }
    if (cust) {
      buyerTier = /^tier[1-5]$/.test(cust.tier) ? cust.tier : GUEST_TIER;
      buyerCity = cust.city?.trim() || null;
      custPickupSource = cust.pickupSource || "";
      custDeliverySource = cust.deliverySource || "";
      // BRAND AUTHORITY — admin picked the brands this customer may see. An empty
      // list means NO restriction (every brand). Applied below as an AND filter so
      // it combines with any brand/category/search filters.
      try {
        const parsed: unknown = JSON.parse(cust.visibleBrands || "[]");
        if (Array.isArray(parsed)) visibleBrandIds = parsed.filter((v): v is string => typeof v === "string" && v.length > 0);
      } catch { /* corrupt JSON → unrestricted */ }
      if (!includeInactive) {
        const whs = await db.warehouse.findMany({
          where: { active: true },
          orderBy: [{ isDefault: "desc" }, { sortOrder: "asc" }],
          select: { id: true, name: true, city: true, isDefault: true, sortOrder: true, nearbyCities: true },
        });
        // WAREHOUSE-SCOPED BROWSING: the buyer picks their godown right after
        // login (the /choose-warehouse gate) and sees ONLY that godown's
        // products — scoped with ANY qty, because finalize plants zero-qty
        // coverage rows for the whole firm catalog (stocked or still being
        // built). No URL escape can bypass the cookie. Legacy fallback when no
        // cookie: the ADMIN-CONFIGURED nearby cities decide first, then the
        // hardcoded belt, then the plain city/pincode score.
        const chosenId = req.cookies.get("dmk_wh")?.value || req.headers.get("x-warehouse-id") || "";
        const chosen = chosenId ? whs.find((w) => w.id === chosenId) : undefined;
        if (chosen) {
          scopedWarehouseId = chosen.id;
          buyerWarehouseName = chosen.name;
        } else {
          const nearby = warehouseForNearbyCities(whs, cust.city);
          const belt = beltOfLocation(cust.city);
          const beltWh = belt ? servingWarehouseFor(whs, belt) : undefined;
          const nearest = nearby ?? beltWh ?? ((cust.city || cust.pincode) ? rankWarehouses(whs, cust.city, cust.pincode)[0] : undefined);
          if (nearest) {
            scopedWarehouseId = nearest.id;
            buyerWarehouseName = nearest.name;
          } else if (warehouseId) {
            scopedWarehouseId = warehouseId;
          }
        }
        if (scopedWarehouseId) where.warehouseStocks = { some: { warehouseId: scopedWarehouseId } };
      }
    }
  }
  if (!buyerWarehouseName && warehouseId) where.warehouseStocks = { some: { warehouseId, qty: { gt: 0 } } };
  if (!Number.isNaN(minPrice) || !Number.isNaN(maxPrice)) {
    // ACCURATE price filter: match the piece price the buyer actually SEES on the card —
    // their own slab's rate (or the customer-wide pickup rule's column), with the exact
    // fallback the client pricing engine applies (tier column 0 → dealerPrice).
    // Filtering raw dealerPrice made results not match prices shown.
    const filterTier = isTierSource(custPickupSource) ? custPickupSource : buyerTier;
    const range: Record<string, number> = {
      ...(Number.isNaN(minPrice) ? {} : { gte: minPrice }),
      ...(Number.isNaN(maxPrice) ? {} : { lte: maxPrice }),
    };
    const seenPrice = {
      OR: [
        { [filterTier]: { gt: 0, ...range } },
        { AND: [{ [filterTier]: { lte: 0 } }, { dealerPrice: range }] },
      ],
    };
    where.AND = [...((where.AND as unknown[]) ?? []), seenPrice];
  }

  // BRAND AUTHORITY filter — non-empty list → this buyer sees ONLY those brands
  // (catalog, search, brand pages, home rails — everything routes through here).
  if (visibleBrandIds.length > 0) {
    where.AND = [...((where.AND as unknown[]) ?? []), { brandId: { in: visibleBrandIds } }];
  }

  // UNPRICED PRODUCTS NEVER REACH BUYERS — a product with NO price at all (every
  // tier column, dealerPrice and deliveryRate empty) would show ₹0 on the cards
  // and bill ₹0 at checkout. ERP sync rows sometimes land before their prices;
  // buyers never see them (an active deal price still counts as a price).
  // Admin keeps full visibility via all=1. SKIPPED for single-product fetches:
  // an admin-pinned price makes such a product buyable for that one buyer (the
  // pin swaps the price in below; order routes keep the ₹0 guard).
  if (!includeInactive && !single) {
    where.AND = [...((where.AND as unknown[]) ?? []), {
      OR: [
        { deliveryRate: { gt: 0 } },
        { dealerPrice: { gt: 0 } },
        { tier1: { gt: 0 } }, { tier2: { gt: 0 } }, { tier3: { gt: 0 } },
        { tier4: { gt: 0 } }, { tier5: { gt: 0 } },
        { isDeal: true, dealPrice: { gt: 0 } },
      ],
    }];
  }

  // BRAND-FIRST ORDER for the merchandised sections: with the default sort,
  // flag views stream company-by-company (every brand's products sit together,
  // never interleaved). Explicit user sorts still win.
  const flagView = flag !== "";
  const orderBy =
    sort === "price-asc" ? { dealerPrice: "asc" as const }
    : sort === "price-desc" ? { dealerPrice: "desc" as const }
    : sort === "name-asc" ? { name: "asc" as const }
    : sort === "new" ? { createdAt: "desc" as const }
    : sort === "discount" ? { mrp: "desc" as const }
    : flagView ? [{ company: "asc" as const }, { name: "asc" as const }]
    : { isTop: "desc" as const };

  const take = single ? 1 : flagAll ? 600 : limit;
  // per-warehouse availability: when scoped, inStock means "stocked at THIS
  // godown" (powers the green dot honestly per location), not stocked anywhere
  const include = {
    brand: { select: { name: true, slug: true, logo: true } },
    ...(scopedWarehouseId
      ? { warehouseStocks: { where: { warehouseId: scopedWarehouseId }, select: { qty: true } } }
      : {}),
  };
  const [total, products] = await Promise.all([
    db.product.count({ where }),
    db.product.findMany({
      where,
      orderBy,
      skip: single || flagAll ? 0 : (page - 1) * limit,
      take,
      include,
    }),
  ]);

  // PER-CUSTOMER PRICE AUTHORITY — the admin may pin a pickup and/or delivery
  // price for THIS buyer on specific products. The override replaces the tier
  // column (pickup source) and the delivery-rate column (delivery source) in the
  // buyer payload, so every client surface — cards, detail, cart, checkout —
  // shows the admin's price automatically; the order routes apply the same
  // overrides when they re-price authoritatively. Missing table (pre-schema-sync
  // window) → no overrides, old behaviour.
  const overrideMap = new Map<string, { pickup: number | null; delivery: number | null }>();
  if (products.length > 0) {
    try {
      const orows = await db.customerProductPrice.findMany({
        where: { customerId, productId: { in: products.map((p) => p.id) } },
        select: { productId: true, pickupPrice: true, deliveryPrice: true },
      });
      for (const o of orows) {
        overrideMap.set(o.productId, { pickup: o.pickupPrice, delivery: o.deliveryPrice });
      }
    } catch { /* table not synced yet → no overrides */ }
  }

  // Buyer-safe payload whitelist: purchase cost and the live stock NUMBER never
  // leave the admin panel (Task 12g + Task 15) — only the boolean availability
  // flag rides along (powers the in-stock glow dot on product images).
  // Tiers + packPrice ride along for the client-side slab pricing engine.
  // Location pricing: the logged-in buyer's city override rides as locPrice (all other
  // cities' overrides stay server-side).
  const safe = products.map((p) => {
    const ov = overrideMap.get(p.id);
    return {
      id: p.id, sku: p.sku, slug: p.slug, name: p.name,
      dealerPrice: p.dealerPrice, basePrice: p.basePrice, mrp: p.mrp,
      tier1: p.tier1, tier2: p.tier2, tier3: p.tier3, tier4: p.tier4, tier5: p.tier5,
      // admin-set per-piece delivery rate — the FIXED delivery price billed on
      // delivery orders. Same for every buyer; never changes with tier (owner rule).
      deliveryRate: p.deliveryRate,
      ...(buyerCity ? { locPrice: locationPriceFor(p.locationPrices, buyerCity) } : {}),
      packPrice: p.packPrice, packQty: p.packQty, piecesPerBox: p.piecesPerBox, unit: p.unit,
      barcode: p.barcode, gst: p.gst, image: p.image,
      inStock: scopedWarehouseId
        ? ((p as unknown as { warehouseStocks?: { qty: number }[] }).warehouseStocks ?? []).some((s) => s.qty > 0)
        : p.stock > 0,
      isHot: p.isHot, isTop: p.isTop, isFeatured: p.isFeatured, isDeal: p.isDeal, dealPrice: p.dealPrice,
      active: p.active, rating: p.rating, reviewCount: p.reviewCount,
      company: p.company,
      brand: p.brand, topId: p.topId, midId: p.midId, endId: p.endId, createdAt: p.createdAt,
    };
  });
  // CUSTOMER-WIDE PRICE AUTHORITY — the admin's all-brands/all-products pricing
  // rule for THIS buyer swaps the payload columns FIRST (the buyer's tier column
  // becomes the rule's pickup source; the delivery rate becomes the rule's
  // delivery source). Per-product pins below still win where both exist.
  if (custPickupSource || custDeliverySource) {
    for (const row of safe) {
      const swap = customerRuleSwap(row, buyerTier, custPickupSource, custDeliverySource);
      if (swap.tierColumn) (row as unknown as Record<string, unknown>)[buyerTier] = swap.tierColumn;
      if (swap.deliveryRate) row.deliveryRate = swap.deliveryRate;
    }
  }

  // apply the admin's per-customer overrides AFTER mapping — the buyer's own tier
  // column (pickup source) and the delivery-rate column get the pinned values
  if (overrideMap.size > 0) {
    for (const row of safe) {
      const ov = overrideMap.get(row.id);
      if (!ov) continue;
      if (ov.pickup && ov.pickup > 0) (row as unknown as Record<string, unknown>)[buyerTier] = ov.pickup;
      if (ov.delivery && ov.delivery > 0) row.deliveryRate = ov.delivery;
    }
  }

  // HIDDEN RATE MODES — "no pickup pricing showing" / "no delivery pricing showing".
  // The admin can switch an entire rate OFF for this buyer (all brands & products):
  // every payload row gets an explicit flag, cards / detail / cart / checkout render
  // that rate as if it never existed, and /api/orders refuses orders in that mode.
  if (isHiddenSource(custPickupSource) || isHiddenSource(custDeliverySource)) {
    for (const row of safe) {
      if (isHiddenSource(custPickupSource)) (row as unknown as Record<string, unknown>).pickupHidden = true;
      if (isHiddenSource(custDeliverySource)) (row as unknown as Record<string, unknown>).deliveryHidden = true;
    }
  }

  const res = NextResponse.json({
    products: safe,
    total: flagAll ? safe.length : total,
    page,
    pages: flagAll ? 1 : Math.max(1, Math.ceil(total / limit)),
    ...(flagAll ? { grouped: true } : {}),
    ...(buyerWarehouseName ? { buyerWarehouse: buyerWarehouseName } : {}),
  });
  // EVERY buyer request is now authenticated (401 above) and PERSONAL — tier
  // prices, brand authority and per-customer price pins all vary by customer,
  // so nothing here may be edge-cached (a shared cache would show one buyer
  // another buyer's prices/brands).
  res.headers.set("Cache-Control", "private, no-store");
  return res;
}
