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

/** Parse a product's locationPrices JSON and return the override for a city/town
 *  (case-insensitive). Undefined = no override for that location. */
export function locationPriceFor(locationPrices: string | null | undefined, city?: string | null): LocationPrice | undefined {
  if (!locationPrices || !city) return undefined;
  try {
    const map = JSON.parse(locationPrices) as Record<string, LocationPrice>;
    if (!map || typeof map !== "object") return undefined;
    const hit = map[city] ?? map[Object.keys(map).find((k) => k.toLowerCase() === city.trim().toLowerCase()) ?? ""];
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
