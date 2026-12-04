/**
 * LIVE end-to-end: admin retier → customer prices follow IMMEDIATELY → restore.
 * Uses the real approved test buyer Karan (8669141645). Read-only on products;
 * the tier change is reverted to the original value at the end.
 */
const BASE = "https://b2b-dmk-mart.vercel.app";

async function jf(url, opts = {}) {
  const res = await fetch(BASE + url, { ...opts, headers: { "content-type": "application/json", ...(opts.headers || {}) }, cache: "no-store" });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text.slice(0, 300); }
  if (!res.ok) throw new Error(`${url} → ${res.status}: ${typeof data === "string" ? data : JSON.stringify(data).slice(0, 200)}`);
  return data;
}
const piecePriceOf = (p, t) => { const m = { tier1: p.tier1 ?? 0, tier2: p.tier2 ?? 0, tier3: p.tier3 ?? 0, tier4: p.tier4 ?? 0, tier5: Number(p.tier5 ?? 0) }; const v = m[t] ?? 0; return Math.round(v > 0 ? v : p.dealerPrice || 0); };
const deliveryOf = (p) => (p.deliveryRate > 0 ? Math.round(p.deliveryRate) : Math.round(p.dealerPrice || 0));

const rows = (await import("./customer-master-rows.json", { with: { type: "json" } })).default;
const buyer = rows.find((r) => r["Mobile Phone"] === "8669141645");

async function loginAndFetch() {
  const login = await jf("/api/auth/login", { method: "POST", body: JSON.stringify({ identifier: buyer["Mobile Phone"], password: buyer["Store Plain Password"] }) });
  const H = { "x-customer-token": login.token };
  const me = await jf("/api/auth/me", { headers: H });
  const prods = await jf("/api/products?page=1&limit=40", { headers: H });
  const list = prods.products ?? prods;
  const target = list.find((p) => p.sku === "PARIWA0149") ?? list.find((p) => (p.tier1 || 0) > 0);
  return { tier: me.customer?.tier, id: me.customer?.id, type: me.customer?.customerType, p: target };
}

const before = await loginAndFetch();
console.log(`BEFORE: tier=${before.tier} · ${before.p.sku} t1=${before.p.tier1} t2=${before.p.tier2} t3=${before.p.tier3} t4=${before.p.tier4} delivCol=${before.p.deliveryRate}`);
console.log(`  → pickup ₹${piecePriceOf(before.p, before.tier)} · delivery ₹${deliveryOf(before.p)}`);

// admin retier tier1
const admin = await jf("/api/admin/login", { method: "POST", body: JSON.stringify({ loginId: "B2B DMK Mart", password: "1234" }) });
const T = admin.token || admin.accessToken;
await jf("/api/admin/customers/approve", { method: "POST", headers: { authorization: `Bearer ${T}` }, body: JSON.stringify({ id: before.id, action: "APPROVE", tier: "tier1", customerType: before.type }) });

const after = await loginAndFetch();
console.log(`AFTER retier→tier1: tier=${after.tier}`);
console.log(`  → pickup ₹${piecePriceOf(after.p, after.tier)} (expect ₹${Math.round(after.p.tier1)}) · delivery ₹${deliveryOf(after.p)} (expect ₹${Math.round(after.p.deliveryRate)} — UNCHANGED)`);
const pickupOk = piecePriceOf(after.p, after.tier) === Math.round(after.p.tier1);
const deliveryOk = deliveryOf(after.p) === Math.round(after.p.deliveryRate) && deliveryOf(before.p) === deliveryOf(after.p);
console.log(`  TIER→PICKUP RULE: ${pickupOk ? "PASS" : "FAIL"} · DELIVERY FIXED: ${deliveryOk ? "PASS" : "FAIL"}`);

// restore original tier
await jf("/api/admin/customers/approve", { method: "POST", headers: { authorization: `Bearer ${T}` }, body: JSON.stringify({ id: before.id, action: "APPROVE", tier: before.tier, customerType: before.type }) });
const restored = await loginAndFetch();
console.log(`RESTORED: tier=${restored.tier} · pickup ₹${piecePriceOf(restored.p, restored.tier)} (expect ₹${piecePriceOf(before.p, before.tier)}) ${piecePriceOf(restored.p, restored.tier) === piecePriceOf(before.p, before.tier) ? "PASS" : "FAIL"}`);
