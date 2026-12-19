/**
 * DMK Mart pricing engine (shared by server routes and client UI).
 *
 * OWNER RULES — fixed, final, nothing else applies (owner directive, no exceptions):
 *   PICKUP price   = the buyer's OWN tier column: a tier1 account sees Product.tier1,
 *                    tier2 → tier2 … tier5 → tier5. No multipliers, no pack economics,
 *                    no packPrice, no city overrides — the column value, as-is.
 *   DELIVERY price = Product.deliveryRate (the admin delivery-rate column), FIXED for
 *                    every buyer — it NEVER changes when a customer's tier changes.
 *   Both rates are WHOLE RUPEES — the ERP tiers arrive with paise artifacts (49.34);
 *   the storefront never shows or bills paise.
 *   Data fallback ONLY when a column is 0/absent: dealerPrice (the product's base
 *   price — fixed per product, tier-independent), then as a FINAL resort the
 *   buyer's own tier column, so lines never show or bill ₹0.
 *
 * Business slabs (Customer.tier → Product tier column):
 *   tier1 = Distributor · tier2 = Wholesale · tier3 = Semi-Wholesale · tier4 = Retailer · tier5 = MRP (retail shelf)
 * Logged-out visitors see WHOLESALE (tier2) piece prices (guests are gate-blocked anyway).
 * No GST anywhere: DMK Mart does not charge or provide GST.
 */

export const GUEST_TIER = "tier2"; // wholesale prices for logged-out visitors (owner rule)

export const TIER_LABEL: Record<string, string> = {
  tier1: "Distributor",
  tier2: "Wholesale",
  tier3: "Semi-Wholesale",
  tier4: "Retailer",
  tier5: "Retail (MRP)",
};

export type Fulfillment = "PICKUP" | "DELIVERY";

/** per-city price override stored on Product.locationPrices (JSON string) */
export interface LocationPrice { dealerPrice?: number; mrp?: number; deliveryRate?: number }

/* locationPrices strings repeat across product rows and visitor requests — the
 * storefront used to JSON.parse the SAME string up to thousands of times per
 * page (fast-anything profile: 66% of storefront CPU, 2.88M calls in the
 * benchmark). The parsed map is a pure function of the string, so a bounded
 * memo returns byte-identical results while parsing each distinct string once.
 * Bounded at 4096 entries with a wholesale clear — no unbounded growth; the
 * memoized map is never handed to callers (this function returns a fresh `out`
 * object), so nothing can mutate the cache. */
const locPriceParseMemo = new Map<string, Record<string, LocationPrice> | null>();
const LOC_PRICE_MEMO_MAX = 4096;

function parseLocPriceMap(locationPrices: string): Record<string, LocationPrice> | null {
  const memoed = locPriceParseMemo.get(locationPrices);
  if (memoed !== undefined) return memoed;
  let parsed: Record<string, LocationPrice> | null = null;
  const map = JSON.parse(locationPrices) as Record<string, LocationPrice>;
  if (map && typeof map === "object") parsed = map;
  if (locPriceParseMemo.size >= LOC_PRICE_MEMO_MAX) locPriceParseMemo.clear();
  locPriceParseMemo.set(locationPrices, parsed);
  return parsed;
}

/** Parse a product's locationPrices JSON and return the override for a city/town
 *  (case-insensitive). Undefined = no override for that location. */
export function locationPriceFor(locationPrices: string | null | undefined, city?: string | null): LocationPrice | undefined {
  if (!locationPrices || !city) return undefined;
  try {
    const map = parseLocPriceMap(locationPrices);
    if (!map) return undefined;
    // profiled hot spot: the case-insensitive sweep used to recompute
    // city.trim().toLowerCase() for EVERY key and even ran when the direct key
    // already matched. Hoisted: one lowercase city, computed only when the
    // direct hit misses. `== null` mirrors `??` exactly (null and undefined
    // both fall through) — behavior locked by scripts/check-pricing-engine.ts.
    let hit = map[city];
    if (hit == null) {
      const want = city.trim().toLowerCase();
      hit = map[Object.keys(map).find((k) => k.toLowerCase() === want) ?? ""];
    }
    if (!hit || typeof hit !== "object") return undefined;
    const out: LocationPrice = {};
    if (typeof hit.dealerPrice === "number" && hit.dealerPrice > 0) out.dealerPrice = hit.dealerPrice;
    if (typeof hit.mrp === "number" && hit.mrp > 0) out.mrp = hit.mrp;
    if (typeof hit.deliveryRate === "number" && hit.deliveryRate > 0) out.deliveryRate = hit.deliveryRate;
    return Object.keys(out).length ? out : undefined;
  } catch {
    return undefined;
  }
}

/** What the pricing engine actually READS — ONLY the tier columns, the delivery
 *  rate and the dealerPrice last-resort. Tier columns are optional here: buyer
 *  payloads (DProduct) ship slabs as undefined when 0/absent, and every lookup
 *  guards with `> 0` before use. TieredProduct (full server rows) satisfies it
 *  structurally, so both server routes and client UI call the same engine.
 *  NOTE: Product.locationPrices city overrides no longer touch billed prices —
 *  the two owner rules above are the single source of truth. */
export interface SlabInput {
  tier1?: number;
  tier2?: number;
  tier3?: number;
  tier4?: number;
  /** retail-shelf (MRP) slab — synced from the ERP tier5Mrp column */
  tier5?: number;
  dealerPrice: number;
  /** admin-set per-piece delivery rate — the FIXED delivery price, same for every buyer */
  deliveryRate?: number;
  packQty?: number;
  piecesPerBox?: number;
}

export interface TieredProduct extends SlabInput {
  tier1: number;
  tier2: number;
  tier3: number;
  tier4: number;
}

/** the buyer's tier column value (0 when that column is empty / tier unknown) */
function tierColumnOf(p: SlabInput, tier: string): number {
  if (tier === "tier1") return p.tier1 ?? 0;
  if (tier === "tier2") return p.tier2 ?? 0;
  if (tier === "tier3") return p.tier3 ?? 0;
  if (tier === "tier4") return p.tier4 ?? 0;
  if (tier === "tier5") return Number(p.tier5 ?? 0);
  return 0;
}

/** PICKUP piece price — the buyer's OWN tier column, WHOLE RUPEES (owner rule:
 *  tier1 account → tier1 price, tier2 → tier2 … tier5 → tier5). dealerPrice is
 *  the last-resort when the tier column is absent, so lines never bill ₹0. */
export function piecePriceOf(p: SlabInput, tier: string): number {
  const t = tierColumnOf(p, tier);
  return Math.round(t > 0 ? t : p.dealerPrice || 0);
}

export const round2 = (n: number) => Math.round(n * 100) / 100;

/** pieces in one PACK / case unit */
export function piecesForUnit(unitType: string, packQty = 1, piecesPerBox = 0): number {
  if (unitType === "SINGLE") return 1;
  if (unitType === "PACK") return Math.max(1, packQty || 1);
  return Math.max(piecesPerBox || 0, (packQty || 1) * 4, 1);
}

/**
 * PICKUP rate — the buyer's tier piece price × pieces in the chosen unit (owner
 * rule, NOTHING else): SINGLE → tier price · PACK → tier price × packQty ·
 * BULK → tier price × casePieces. Pure quantity math — no discounts, no packPrice.
 */
export function pickupUnitPrice(p: SlabInput, tier: string, unitType: string): number {
  const piece = piecePriceOf(p, tier);
  if (unitType === "SINGLE") return piece;
  if (unitType === "PACK") return piece * Math.max(1, p.packQty || 1);
  return piece * piecesForUnit("BULK", p.packQty, p.piecesPerBox);
}

/**
 * DELIVERY rate — the product's FIXED delivery-rate column (owner rule), WHOLE
 * RUPEES. The tier argument only matters in the FINAL data fallback: the admin
 * has set neither a delivery rate nor a dealerPrice, so the buyer's own tier
 * column is the last resort — an unpriced product never bills/shows ₹0.
 * Every product WITH a delivery rate (or dealerPrice) keeps the fixed,
 * tier-independent rate.   SINGLE → rate · PACK → rate × packQty · BULK → rate × casePieces
 */
export function deliveryUnitPrice(p: SlabInput, tier: string, unitType: string): number {
  const rate = p.deliveryRate && p.deliveryRate > 0 ? Math.round(p.deliveryRate)
    : p.dealerPrice && p.dealerPrice > 0 ? Math.round(p.dealerPrice)
    : piecePriceOf(p, tier);
  if (unitType === "SINGLE") return rate;
  if (unitType === "PACK") return rate * Math.max(1, p.packQty || 1);
  return rate * piecesForUnit("BULK", p.packQty, p.piecesPerBox);
}

/** unit price for a line under a fulfillment mode */
export function unitPriceForLine(
  p: SlabInput,
  tier: string,
  unitType: string,
  fulfillment: Fulfillment = "DELIVERY"
): number {
  return fulfillment === "PICKUP"
    ? pickupUnitPrice(p, tier, unitType)
    : deliveryUnitPrice(p, tier, unitType);
}

export const isFulfillment = (v: unknown): v is Fulfillment => v === "PICKUP" || v === "DELIVERY";

/* ── CUSTOMER-WIDE PRICE AUTHORITY (all brands · all products) ────────────────
 * The admin may point ONE customer's pricing at a different price column for
 * EVERY product of EVERY brand — or drop a rate off this buyer's UI entirely:
 *   pickup source   "" = the buyer's own tier column (owner rule)
 *                   | "tier1".."tier5" — that slab column, every product
 *                   | "hidden" — NO pickup pricing anywhere for this buyer
 *                     (cards, detail, cart, checkout) and pickup orders refused
 *   delivery source "" = the fixed delivery-rate column (owner rule)
 *                   | "tier1".."tier5" — that slab column as the delivery rate
 *                   | "pickup" — this buyer's pickup piece price
 *                   | "hidden" — NO delivery pricing anywhere for this buyer
 * A 0 in the chosen column means "keep the default there" (the engine's
 * dealerPrice fallback keeps the line off ₹0). Per-product pins
 * (CustomerProductPrice) are applied ON TOP and win over these rules —
 * priority: product pin > customer-wide rule > owner's global two rules. */
export type TierSource = "tier1" | "tier2" | "tier3" | "tier4" | "tier5";

export const isTierSource = (v: unknown): v is TierSource =>
  v === "tier1" || v === "tier2" || v === "tier3" || v === "tier4" || v === "tier5";

/** "hidden" source — the admin switched this rate OFF for the buyer: no price
 *  shown anywhere (cards, detail, cart, checkout) and orders in that mode are
 *  refused server-side (customerRuleSwap ignores it — staff sales tools keep
 *  default pricing, they see prices regardless). */
export const PRICE_HIDDEN = "hidden";
export const isHiddenSource = (v: unknown): v is "hidden" => v === PRICE_HIDDEN;

/** Column values to swap into a buyer payload / re-price for one product under
 *  this customer's wide rules. Undefined = leave the default value in place. */
export function customerRuleSwap(
  p: SlabInput,
  buyerTier: string,
  pickupSource: string | null | undefined,
  deliverySource: string | null | undefined,
): { tierColumn?: number; deliveryRate?: number } {
  const out: { tierColumn?: number; deliveryRate?: number } = {};
  if (isTierSource(pickupSource)) {
    const v = Math.round(tierColumnOf(p, pickupSource));
    if (v > 0) out.tierColumn = v;
  }
  if (deliverySource === "pickup") {
    // delivery billed at THIS buyer's pickup piece price (after the pickup rule)
    const own = tierColumnOf(p, buyerTier);
    const piece = out.tierColumn ?? (own > 0 ? own : p.dealerPrice || 0);
    if (piece > 0) out.deliveryRate = Math.round(piece);
  } else if (isTierSource(deliverySource)) {
    const v = Math.round(tierColumnOf(p, deliverySource));
    if (v > 0) out.deliveryRate = v;
  }
  return out;
}
