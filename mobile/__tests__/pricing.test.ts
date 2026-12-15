/** Pricing engine rules — the same owner rules the website enforces:
 *  PICKUP = the buyer's own tier column (whole rupees) · DELIVERY = the
 *  product's FIXED delivery-rate column (never changes with tier). */
import {
  DELIVERY_FEE,
  deliveryUnitPrice,
  discountPct,
  formatINR,
  pickupUnitPrice,
  piecesForUnit,
} from "../src/lib/pricing";
import type { ApiProduct } from "../src/lib/api";

const product = {
  id: "p1",
  dealerPrice: 100,
  tier1: 80,
  tier2: 90,
  tier3: 95,
  tier4: 110,
  tier5: 120,
  deliveryRate: 105,
  packQty: 12,
  piecesPerBox: 48,
  mrp: 150,
  isDeal: false,
  dealPrice: 0,
} as unknown as ApiProduct;

describe("owner pricing rules", () => {
  test("PICKUP uses the buyer's OWN tier column, whole rupees", () => {
    expect(pickupUnitPrice(product, "tier1", "SINGLE")).toBe(80);
    expect(pickupUnitPrice(product, "tier2", "SINGLE")).toBe(90);
    // tier column missing → falls back to dealerPrice, never bills ₹0
    expect(pickupUnitPrice({ ...product, tier2: 0 }, "tier2", "SINGLE")).toBe(100);
  });

  test("DELIVERY uses the FIXED delivery-rate column — never changes with tier", () => {
    expect(deliveryUnitPrice(product, "tier1", "SINGLE")).toBe(105);
    expect(deliveryUnitPrice(product, "tier5", "SINGLE")).toBe(105);
  });

  test("pack rates multiply the piece rate by packQty", () => {
    expect(pickupUnitPrice(product, "tier2", "PACK")).toBe(90 * 12);
    expect(deliveryUnitPrice(product, "tier2", "PACK")).toBe(105 * 12);
  });

  test("piecesForUnit — SINGLE=1, PACK=packQty, BULK=piecesPerBox", () => {
    expect(piecesForUnit("SINGLE")).toBe(1);
    expect(piecesForUnit("PACK", 12)).toBe(12);
    expect(piecesForUnit("BULK", 12, 48)).toBe(48);
  });

  test("cart checkout fallback: DELIVERY_FEE exists for the server-side estimate", () => {
    // the MOBILE cart no longer displays or adds a delivery charge (owner rule:
    // one Total Amount) — the flat fee stays only inside the server estimate
    expect(DELIVERY_FEE).toBeGreaterThan(0);
  });

  test("discountPct mirrors the web % OFF badge", () => {
    expect(discountPct(150, 105)).toBe(30);
    expect(discountPct(150, 150)).toBe(0);
    expect(discountPct(150, 160)).toBe(0);
    expect(discountPct(0, 100)).toBe(0);
  });

  test("formatINR renders Indian grouping", () => {
    expect(formatINR(123456.5)).toBe("₹1,23,456.5");
  });
});
