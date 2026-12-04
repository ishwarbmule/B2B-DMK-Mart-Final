/**
 * Read-only prod verification — the CARD PRICING rules as buyers see them.
 * (DOM-level check of the rendered cards is done separately with agent-browser;
 *  product cards are client-rendered so plain HTML fetches can't see them.)
 *
 *  1. login a real approved customer → tier from /api/auth/me
 *  2. GET /api/products → for priced products print expected card values:
 *       HEADLINE (big price) = DELIVERY = fixed deliveryRate column (dealerPrice
 *       fallback when the admin column is empty) — never changes with tier
 *       PICKUP row = the buyer's own tier column, whole rupees
 *  3. assert NO unpriced product (every column empty) ships to buyers —
 *     unpriced rows are filtered from the catalog (they'd show/bill ₹0)
 *  4. assert a second account sees the SAME delivery price (tier-independent)
 */
const BASE = "https://b2b-dmk-mart.vercel.app";

async function jf(url, opts = {}) {
  const res = await fetch(BASE + url, { ...opts, headers: { "content-type": "application/json", ...(opts.headers || {}) }, cache: "no-store" });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text.slice(0, 300); }
  if (!res.ok) throw new Error(`${url} → ${res.status}: ${typeof data === "string" ? data : JSON.stringify(data).slice(0, 200)}`);
  return data;
}

const rows = (await import("./customer-master-rows.json", { with: { type: "json" } })).default;
const approved = rows.filter((r) => r["Store Approval Status"] === "Approved" && r["Store Plain Password"] && r["Store Plain Password"] !== "N/A");

async function loginAs(phone, password) {
  const login = await jf("/api/auth/login", { method: "POST", body: JSON.stringify({ identifier: phone, password }) });
  const token = login.token || login.customerToken;
  if (!token) throw new Error(`no token for ${phone}`);
  const me = await jf("/api/auth/me", { headers: { "x-customer-token": token } });
  return { token, tier: me.customer?.tier ?? "tier2" };
}

async function catalog(token) {
  const prods = await jf("/api/products?page=1&limit=60", { headers: { "x-customer-token": token } });
  return prods.products ?? prods;
}

const fmt = (n) => "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 });
const tierCol = (p, t) => ({ tier1: p.tier1 ?? 0, tier2: p.tier2 ?? 0, tier3: p.tier3 ?? 0, tier4: p.tier4 ?? 0, tier5: Number(p.tier5 ?? 0) }[t] ?? 0);
const pickupOf = (p, t) => { const v = tierCol(p, t); return Math.round(v > 0 ? v : p.dealerPrice || 0); };
const deliveryOf = (p) => (p.deliveryRate > 0 ? Math.round(p.deliveryRate) : Math.round((p.dealerPrice || 0)));

let fail = 0;

// ── account 1: card values ──
const a = approved[0];
const acc = await loginAs(a["Mobile Phone"], a["Store Plain Password"]);
const list = await catalog(acc.token);
console.log(`=== ${a["Mobile Phone"]} — tier ${acc.tier} · ${list.length} products in first page ===`);
const priced = list.filter((p) => deliveryOf(p) > 0 || pickupOf(p, acc.tier) > 0).slice(0, 4);
for (const p of priced) {
  const headline = deliveryOf(p);
  const pickup = pickupOf(p, acc.tier);
  console.log(`${p.sku} ${p.name.slice(0, 32)}  delivCol=${p.deliveryRate} dealer=${p.dealerPrice} tierCol=${tierCol(p, acc.tier)}`);
  console.log(`   → card: HEADLINE/DELIVERY ${fmt(headline)} · PICKUP ${fmt(pickup)} (tier column)`);
}

// ── UNPRICED rows must never ship to buyers ──
const unpriced = list.filter((p) =>
  !(p.deliveryRate > 0) && !(p.dealerPrice > 0) &&
  !((p.tier1 || 0) > 0) && !((p.tier2 || 0) > 0) && !((p.tier3 || 0) > 0) &&
  !((p.tier4 || 0) > 0) && !(Number(p.tier5 || 0) > 0) &&
  !(p.isDeal && (p.dealPrice || 0) > 0));
console.log(`\nunpriced products in buyer payload: ${unpriced.length} ${unpriced.length === 0 ? "✓ PASS" : "✗ FAIL"}`);
if (unpriced.length) { fail++; console.log(unpriced.slice(0, 5).map((p) => `   ${p.sku} ${p.name}`).join("\n")); }

// ── account 2 (different tier if available): delivery price must be IDENTICAL ──
const b = approved.find((r) => r["Mobile Phone"] !== a["Mobile Phone"]);
if (b) {
  const acc2 = await loginAs(b["Mobile Phone"], b["Store Plain Password"]);
  const list2 = await catalog(acc2.token);
  const bySku2 = new Map(list2.map((p) => [p.sku, p]));
  let fixedOk = 0, fixedBad = 0, compared = 0;
  for (const p of priced) {
    const q = bySku2.get(p.sku);
    if (!q) continue;
    compared++;
    const d1 = deliveryOf(p), d2 = deliveryOf(q);
    // products WITHOUT an admin delivery rate fall back to the product's own
    // dealerPrice — still tier-independent, so both accounts must agree either way
    if (d1 === d2) fixedOk++; else { fixedBad++; console.log(`   ✗ ${p.sku}: delivery ${d1} vs ${d2}`); }
  }
  console.log(`\nFIXED-DELIVERY across tiers (${acc.tier} vs ${acc2.tier}): ${compared} compared · identical=${fixedOk} · differing=${fixedBad} ${fixedBad === 0 ? "✓ PASS" : "✗ FAIL"}`);
  if (fixedBad) fail++;
}

console.log(`\n${fail === 0 ? "ALL CHECKS PASSED" : "CHECKS FAILED"}`);
process.exit(fail === 0 ? 0 : 1);
