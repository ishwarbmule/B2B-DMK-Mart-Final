/**
 * check-pricing-engine.ts — behavioral oracle for the storefront pricing + geo
 * engines (fast-anything [checks]; also safe to run by hand):
 *
 *   node scripts/check-pricing-engine.ts
 *
 * Exit 0 = every case matches its recorded expectation. Exit 1 = behavior
 * drifted — a bug in the engine or in an optimization. Covers the edge cases
 * the storefront hits in production: direct-key hits, case-insensitive hits,
 * parenthesized city names ("Loni (Ahmednagar)"), missing/empty/null cities,
 * malformed JSON, non-object JSON, keys whose value is null (must fall through
 * to the case-insensitive sweep), zero/negative price fields (filtered out),
 * unit conversions (SINGLE/PACK/BULK) and the customer-wide rule swap.
 *
 * Output is fully deterministic (seeded corpus, explicit expectations).
 */
import {
  locationPriceFor,
  pickupUnitPrice,
  deliveryUnitPrice,
  unitPriceForLine,
  customerRuleSwap,
  piecesForUnit,
} from "../src/lib/pricing.ts";
import {
  warehouseScore,
  rankWarehouses,
  parseNearbyCities,
  warehouseForNearbyCities,
  rankWarehousesForBuyer,
} from "../src/lib/geo.ts";

let failures = 0;
let checks = 0;

/** deep-equal for plain JSON values (used for every expectation) */
function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function expect(label: string, got: unknown, want: unknown): void {
  checks++;
  if (!same(got, want)) {
    failures++;
    console.error(`FAIL ${label}`);
    console.error(`  got:  ${JSON.stringify(got)}`);
    console.error(`  want: ${JSON.stringify(want)}`);
  }
}

/* ── locationPriceFor: recorded expectations ───────────────────────────────── */

const LOC = JSON.stringify({
  "Pune": { dealerPrice: 100, mrp: 120, deliveryRate: 15 },
  "Mumbai": { dealerPrice: 90, mrp: 0, deliveryRate: -5 },
  "Loni (Ahmednagar)": { deliveryRate: 22 },
});

expect("direct hit", locationPriceFor(LOC, "Pune"), { dealerPrice: 100, mrp: 120, deliveryRate: 15 });
expect("case-insensitive hit (lower city key)", locationPriceFor(JSON.stringify({ pune: { dealerPrice: 77 } }), "PUNE"), { dealerPrice: 77 });
expect("case-insensitive hit (upper city key)", locationPriceFor(JSON.stringify({ MUMBAI: { dealerPrice: 55 } }), "mumbai"), { dealerPrice: 55 });
expect("case-insensitive hit (single space, diff case)", locationPriceFor(JSON.stringify({ "Navi mumbai": { dealerPrice: 31 } }), "NAVI MUMBAI"), { dealerPrice: 31 });
expect("key spacing differs → no match", locationPriceFor(JSON.stringify({ "Navi  mumbai": { dealerPrice: 31 } }), "navi mumbai"), undefined);
expect("paren city direct", locationPriceFor(LOC, "Loni (Ahmednagar)"), { deliveryRate: 22 });
expect("null-valued key, sweep hit but null → undefined", locationPriceFor(JSON.stringify({ Pune: null, pune: { dealerPrice: 9 } }), "Pune"), undefined);
expect("null-valued key, no alt case key → undefined", locationPriceFor(JSON.stringify({ Pune: null, "pune ex": { dealerPrice: 9 } }), "Pune"), undefined);
expect("zero fields filtered", locationPriceFor(JSON.stringify({ Nashik: { dealerPrice: 0, mrp: 88 } }), "Nashik"), { mrp: 88 });
expect("negative delivery filtered", locationPriceFor(LOC, "Mumbai"), { dealerPrice: 90 });
expect("empty-object override → undefined", locationPriceFor(JSON.stringify({ Nashik: {} }), "Nashik"), undefined);
expect("missing city → undefined", locationPriceFor(LOC, "Nagpur"), undefined);
expect("null string → undefined", locationPriceFor(null, "Pune"), undefined);
expect("empty string → undefined", locationPriceFor("", "Pune"), undefined);
expect("missing city arg → undefined", locationPriceFor(LOC, ""), undefined);
expect("null city → undefined", locationPriceFor(LOC, null), undefined);
expect("invalid JSON → undefined", locationPriceFor("{not json", "Pune"), undefined);
expect("JSON number → undefined", locationPriceFor("42", "Pune"), undefined);
expect("JSON array → undefined", locationPriceFor('[{"x":1}]', "Pune"), undefined);
expect("JSON null → undefined", locationPriceFor("null", "Pune"), undefined);
expect("override as non-object → undefined", locationPriceFor(JSON.stringify({ Pune: 7 }), "Pune"), undefined);
expect("null field inside override dropped", locationPriceFor(JSON.stringify({ Pune: { dealerPrice: null, mrp: 66 } }), "Pune"), { mrp: 66 });
expect("string-number field dropped", locationPriceFor(JSON.stringify({ Pune: { dealerPrice: "100" } }), "Pune"), undefined);

/* ── pricing math: recorded expectations ────────────────────────────────────── */

const P = {
  tier1: 90, tier2: 95, tier3: 98, tier4: 100, tier5: 120,
  dealerPrice: 92, deliveryRate: 10, packQty: 12, piecesPerBox: 48,
};
expect("pickup piece tier2", pickupUnitPrice(P, "tier2", "SINGLE"), 95);
expect("pickup pack tier2", pickupUnitPrice(P, "tier2", "PACK"), 95 * 12);
expect("pickup bulk tier2", pickupUnitPrice(P, "tier2", "BULK"), 95 * 48);
expect("delivery fixed rate single", deliveryUnitPrice(P, "tier2", "SINGLE"), 10);
expect("delivery fixed rate bulk", deliveryUnitPrice(P, "tier2", "BULK"), 10 * 48);
expect("delivery falls to dealerPrice", deliveryUnitPrice({ ...P, deliveryRate: 0 }, "tier2", "SINGLE"), 92);
expect("delivery falls to tier column", deliveryUnitPrice({ ...P, deliveryRate: 0, dealerPrice: 0 }, "tier1", "SINGLE"), 90);
expect("unit line DELIVERY", unitPriceForLine(P, "tier3", "SINGLE", "DELIVERY"), 10);
expect("unit line PICKUP", unitPriceForLine(P, "tier3", "SINGLE", "PICKUP"), 98);
expect("piecesForUnit pack", piecesForUnit("PACK", 12, 48), 12);
expect("piecesForUnit bulk", piecesForUnit("BULK", 12, 48), 48);
expect("piecesForUnit bulk min 4", piecesForUnit("BULK", 0, 0), 4);
expect("rule swap tier column", customerRuleSwap(P, "tier2", "tier3", null), { tierColumn: 98 });
expect("rule swap delivery pickup", customerRuleSwap(P, "tier2", null, "pickup"), { deliveryRate: 95 });
expect("rule swap delivery tier", customerRuleSwap(P, "tier2", null, "tier1"), { deliveryRate: 90 });
expect("rule swap hidden sources", customerRuleSwap(P, "tier2", "hidden", "hidden"), {});
expect("rule swap zeros dropped", customerRuleSwap({ ...P, tier3: 0 }, "tier2", "tier3", null), {});

/* ── geo: recorded expectations ─────────────────────────────────────────────── */

const WHS = [
  { id: "a", city: "Pune", address: "MIDC Pune - 411001", isDefault: false, sortOrder: 1, nearbyCities: JSON.stringify(["Mumbai", "Thane"]) },
  { id: "b", city: "Mumbai", address: "Andheri - 400053", isDefault: true, sortOrder: 2, nearbyCities: null },
  { id: "c", city: "Nashik", address: null, isDefault: false, sortOrder: 0, nearbyCities: "not json" },
];
expect("score same city", warehouseScore(WHS[0], "Pune", null), 0);
expect("score pin region", warehouseScore(WHS[1], "Nagpur", "400712"), 1);
expect("score elsewhere", warehouseScore(WHS[2], "Nagpur", "440001"), 2);
expect("rank default wins ties", rankWarehouses(WHS, "Nagpur", "440099").map((w) => w.id), ["b", "c", "a"]);
expect("rank city first", rankWarehouses(WHS, "pune").map((w) => w.id), ["a", "b", "c"]);
expect("parseNearbyCities ok", parseNearbyCities('["Mumbai"," Thane "]'), ["Mumbai", "Thane"]);
expect("parseNearbyCities malformed", parseNearbyCities("not json"), []);
expect("parseNearbyCities null", parseNearbyCities(null), []);
expect("parseNearbyCities non-array", parseNearbyCities('{"a":1}'), []);
expect("nearby exact match", warehouseForNearbyCities(WHS, "Mumbai")?.id, "a");
expect("nearby fragment match (paren city)", warehouseForNearbyCities([WHS[0]], "mumbai (west)")?.id, "a");
expect("nearby no fragment → undefined", warehouseForNearbyCities([WHS[0]], "nagpur") ?? null, null);
expect("buyer rank nearby first", rankWarehousesForBuyer(WHS, "Mumbai", null).map((w) => w.id), ["a", "b", "c"]);

/* ── seeded property sweep: one deterministic hash over thousands of calls ──── */

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(50501);
const cities = ["Pune", "pune", "MUMBAI", "Loni (Ahmednagar)", "Nashik", "", "  ", "Nagpur"];
let hash = 0;
for (let i = 0; i < 2000; i++) {
  const n = Math.floor(rnd() * 4);
  const obj: Record<string, { dealerPrice?: number; mrp?: number }> = {};
  for (let j = 0; j < n; j++) obj[cities[Math.floor(rnd() * cities.length)]] = { dealerPrice: Math.floor(rnd() * 100), mrp: Math.floor(rnd() * 100) };
  const raw = rnd() < 0.1 ? "{broken" : JSON.stringify(obj);
  const city = cities[Math.floor(rnd() * cities.length)];
  const r = locationPriceFor(raw, city);
  hash = (hash * 31 + (r ? (r.dealerPrice ?? -1) + 7 * (r.mrp ?? -1) : 9999)) % 2147483647;
}
expect("property sweep hash", hash, 27875389);

/* ── result ─────────────────────────────────────────────────────────────────── */

if (failures > 0) {
  console.error(`PRICING_ORACLE FAIL ${failures}/${checks}`);
  process.exit(1);
}
console.log(`PRICING_ORACLE OK ${checks}/${checks}`);
