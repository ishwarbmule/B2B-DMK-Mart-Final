/**
 * bench-storefront.ts — deterministic profiling workload for fast-anything.
 *
 * Exercises the storefront's hottest pure code paths (the ones that run on
 * EVERY product row, for EVERY visitor, on EVERY page load):
 *   - locationPriceFor / unitPriceForLine (src/lib/pricing.ts) — per-city JSON
 *     overrides parsed per call + tier/unit price math for cards, cart, checkout
 *   - rankWarehousesForBuyer / parseNearbyCities (src/lib/geo.ts) — nearest-
 *     warehouse ranking + admin service-area matching on /api/auth/me
 *
 * Output is a deterministic checksum (seeded PRNG, no Date/Math.random in the
 * printed values) so fast-anything can verify that an optimization preserved
 * behavior exactly. Run: node scripts/bench-storefront.ts
 */
import {
  locationPriceFor,
  unitPriceForLine,
  customerRuleSwap,
} from "../src/lib/pricing.ts";
import {
  rankWarehousesForBuyer,
  parseNearbyCities,
} from "../src/lib/geo.ts";

/* ── seeded PRNG (mulberry32) — same data every run ────────────────────────── */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(20261219);
const pickCity = (i: number) => {
  const cities = ["Pune", "Mumbai", "Nashik", "Nagpur", "Thane", "Aurangabad", "Solapur", "Kolhapur", "Amravati", "Loni (Ahmednagar)", "Wagholi", "Hinjewadi", "Pimpri", "Chinchwad", "Kalyan", "Dombivli", "Vasai", "Navi Mumbai", "Satara", "Sangli"];
  return cities[i % cities.length] + (i >= cities.length ? " Ex" : "");
};

/* ── synthetic dataset (shapes mirror the real storefront payloads) ────────── */
const TIERS = ["tier1", "tier2", "tier3", "tier4", "tier5"];
const UNITS = ["SINGLE", "PACK", "BULK"] as const;

interface BenchProduct {
  tier1: number; tier2: number; tier3: number; tier4: number; tier5: number;
  dealerPrice: number; deliveryRate: number; packQty: number; piecesPerBox: number;
  locationPrices: string | null;
}

const PRODUCTS: BenchProduct[] = [];
for (let i = 0; i < 4000; i++) {
  const base = 40 + Math.floor(rnd() * 900);
  const hasLoc = rnd() < 0.35;
  const locMap: Record<string, { dealerPrice?: number; mrp?: number; deliveryRate?: number }> = {};
  if (hasLoc) {
    const n = 2 + Math.floor(rnd() * 5);
    for (let j = 0; j < n; j++) {
      locMap[pickCity(i + j * 7)] = {
        dealerPrice: base - 2 + Math.floor(rnd() * 5),
        mrp: base + 20 + Math.floor(rnd() * 40),
        ...(rnd() < 0.5 ? { deliveryRate: 5 + Math.floor(rnd() * 30) } : {}),
      };
    }
  }
  PRODUCTS.push({
    tier1: base - 8, tier2: base - 4, tier3: base - 2, tier4: base,
    tier5: base + 25, dealerPrice: base - 3,
    deliveryRate: rnd() < 0.8 ? 6 + Math.floor(rnd() * 28) : 0,
    packQty: 1 + Math.floor(rnd() * 24), piecesPerBox: 12 + Math.floor(rnd() * 96),
    locationPrices: hasLoc ? JSON.stringify(locMap) : null,
  });
}

interface BenchWh { id: string; city: string; address: string; isDefault: boolean; sortOrder: number; nearbyCities: string | null }
const WAREHOUSES: BenchWh[] = [];
for (let i = 0; i < 36; i++) {
  const nearby = rnd() < 0.6
    ? JSON.stringify(Array.from({ length: 2 + Math.floor(rnd() * 6) }, (_, j) => pickCity(i * 5 + j * 11)))
    : null;
  WAREHOUSES.push({
    id: `wh-${i}`, city: pickCity(i * 3),
    address: `Plot ${i}, MIDC Phase ${i % 4}, ${pickCity(i * 2)} - ${400000 + i * 137} Maharashtra`,
    isDefault: i === 0, sortOrder: i,
    nearbyCities: nearby,
  });
}

const BUYERS = Array.from({ length: 60 }, (_, i) => ({
  city: pickCity(i * 2 + 1),
  pincode: String(411000 + i * 331).slice(0, 6),
  tier: TIERS[i % 5],
}));

/* ── workload ──────────────────────────────────────────────────────────────── */
const ITERATIONS = 12;

function benchPricing(): number {
  let sum = 0;
  for (let it = 0; it < ITERATIONS; it++) {
    for (const p of PRODUCTS) {
      for (const b of BUYERS) {
        const loc = locationPriceFor(p.locationPrices, b.city);
        if (loc && loc.mrp) sum += loc.mrp;
        for (const u of UNITS) {
          sum += unitPriceForLine(p, b.tier, u, "PICKUP");
          sum += unitPriceForLine(p, b.tier, u, "DELIVERY");
        }
        customerRuleSwap(p, b.tier, it % 4 === 0 ? "tier3" : null, it % 5 === 0 ? "pickup" : null);
      }
    }
  }
  return sum;
}

function benchRanking(): number {
  let hash = 0;
  for (let it = 0; it < ITERATIONS; it++) {
    for (const b of BUYERS) {
      const ranked = rankWarehousesForBuyer(WAREHOUSES, b.city, b.pincode);
      hash = (hash * 31 + ranked.length + (ranked[0]?.id.length ?? 0) + (ranked[1]?.sortOrder ?? 0)) % 2147483647;
      if (it % 3 === 0) {
        for (const w of WAREHOUSES) {
          const cities = parseNearbyCities(w.nearbyCities);
          hash += cities.length;
        }
      }
    }
  }
  return hash;
}

const t0 = performance.now();
const priceSum = benchPricing();
const t1 = performance.now();
const rankHash = benchRanking();
const t2 = performance.now();

// ONLY deterministic checksums are printed (fast-anything verifies output
// equality — timing lines would make every run "different" and block verify).
void t0; void t1; void t2;
console.log(`PRICE_SUM ${priceSum.toFixed(6)}`);
console.log(`RANK_HASH ${rankHash}`);
