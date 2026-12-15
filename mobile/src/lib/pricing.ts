/**
 * Client pricing engine — a direct port of the website's src/lib/pricing.ts
 * so the app shows the exact same prices as the website (server re-checks
 * every line at order time; the response `bill` is authoritative).
 *
 * OWNER RULES: PICKUP = the buyer's own tier column (tier1 → tier1 … tier5 →
 * tier5), WHOLE RUPEES · DELIVERY = the product's FIXED delivery-rate column,
 * same for every buyer, never changes with tier. Nothing else applies.
 */
import type { ApiProduct } from "./api";

export type TieredProduct = {
  tier1?: number;
  tier2?: number;
  tier3?: number;
  tier4?: number;
  tier5?: number;
  dealerPrice?: number;
  deliveryRate?: number;
  packPrice?: number;
  packQty?: number;
  piecesPerBox?: number;
  locPrice?: { dealerPrice?: number; deliveryRate?: number } | null;
};

export type Fulfillment = "PICKUP" | "DELIVERY";

export const round2 = (n: number) => Math.round(n * 100) / 100;

/** % OFF badge on cards — mirrors the web discountPct (mrp vs headline price) */
export function discountPct(mrp?: number, price?: number): number {
  if (!mrp || !price || price <= 0 || mrp <= price) return 0;
  return Math.round(((mrp - price) / mrp) * 100);
}

export const formatINR = (n: number) => {
  const v = Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
  return "₹" + v.toLocaleString("en-IN", { maximumFractionDigits: 2 });
};

/** the buyer's tier column value (0 when that column is empty / tier unknown) */
function tierColumnOf(p: TieredProduct, tier: string): number {
  if (tier === "tier1") return p.tier1 ?? 0;
  if (tier === "tier2") return p.tier2 ?? 0;
  if (tier === "tier3") return p.tier3 ?? 0;
  if (tier === "tier4") return p.tier4 ?? 0;
  if (tier === "tier5") return Number(p.tier5 ?? 0);
  return 0;
}

/** PICKUP piece price — the buyer's OWN tier column, WHOLE RUPEES (dealerPrice
 *  last-resort when the tier column is absent, so lines never bill ₹0) */
export function piecePriceOf(p: TieredProduct, tier: string): number {
  const t = tierColumnOf(p, tier);
  return Math.round(t > 0 ? t : p.dealerPrice || 0);
}

/** pieces in one PACK / case unit */
export function piecesForUnit(unitType: string, packQty = 1, piecesPerBox = 0): number {
  if (unitType === "SINGLE") return 1;
  if (unitType === "PACK") return Math.max(1, packQty || 1);
  return Math.max(piecesPerBox || 0, (packQty || 1) * 4, 1);
}

/** PICKUP rate — the buyer's tier piece price × pieces in the chosen unit.
 *  Pure quantity math — no discounts, no packPrice (owner rule). */
export function pickupUnitPrice(p: TieredProduct, tier: string, unitType: string): number {
  const piece = piecePriceOf(p, tier);
  if (unitType === "SINGLE") return piece;
  if (unitType === "PACK") return piece * Math.max(1, p.packQty || 1);
  return piece * piecesForUnit("BULK", p.packQty, p.piecesPerBox);
}

/** DELIVERY rate — the product's FIXED delivery-rate column, WHOLE RUPEES.
 *  The tier argument only matters in the FINAL data fallback (same as the
 *  website engine): the admin set neither a delivery rate nor a dealerPrice,
 *  so the buyer's own tier column is the last resort — an unpriced product
 *  never bills/shows ₹0. */
export function deliveryUnitPrice(p: TieredProduct, tier: string, unitType: string): number {
  const rate = (p.deliveryRate ?? 0) > 0
    ? Math.round(p.deliveryRate as number)
    : (p.dealerPrice ?? 0) > 0
      ? Math.round(p.dealerPrice as number)
      : piecePriceOf(p, tier);
  if (unitType === "SINGLE") return rate;
  if (unitType === "PACK") return rate * Math.max(1, p.packQty || 1);
  return rate * piecesForUnit("BULK", p.packQty, p.piecesPerBox);
}

export function unitPriceForLine(p: TieredProduct, tier: string, unitType: string, fulfillment: Fulfillment): number {
  return fulfillment === "PICKUP" ? pickupUnitPrice(p, tier, unitType) : deliveryUnitPrice(p, tier, unitType);
}

/** card display price — deal price wins when active (mirrors ProductCard on the site) */
export function displayPrice(p: ApiProduct, tier: string, fulfillment: Fulfillment, unitType: "SINGLE" | "PACK"): number {
  const piece = piecePriceOf(p, tier);
  if (unitType === "SINGLE") {
    if (p.isDeal && (p.dealPrice ?? 0) > 0 && fulfillment === "DELIVERY") return p.dealPrice;
    return fulfillment === "PICKUP" ? pickupUnitPrice(p, tier, "SINGLE") : piece;
  }
  return pickupUnitPrice(p, tier, "PACK");
}

export const DELIVERY_FEE = 250; // flat delivery charge — matches the server
