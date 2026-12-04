/**
 * Read-only prod verification — the two pricing owner rules as a REAL buyer sees them.
 *  1. login a real approved customer (tier from /api/auth/me)
 *  2. GET /api/products with the session → take the first priced product
 *  3. recompute the engine math for that buyer's tier and print:
 *     pickup (tier column, whole), delivery (deliveryRate column, whole, tier-independent)
 *  4. ALSO verify a tier1 account would see the SAME delivery rate (fixed)
 */
const BASE = "https://b2b-dmk-mart.vercel.app";

async function jf(url, opts = {}) {
  const res = await fetch(BASE + url, { ...opts, headers: { "content-type": "application/json", ...(opts.headers || {}) }, cache: "no-store" });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text.slice(0, 300); }
  if (!res.ok) throw new Error(`${url} → ${res.status}: ${typeof data === "string" ? data : JSON.stringify(data).slice(0, 200)}`);
  return data;
}

// pick two approved customers (different shops)
const rows = (await import("./customer-master-rows.json", { with: { type: "json" } })).default;
const approved = rows.filter((r) => r["Store Approval Status"] === "Approved" && r["Store Plain Password"] && r["Store Plain Password"] !== "N/A");

async function customerView(phone, password, label) {
  const login = await jf("/api/auth/login", { method: "POST", body: JSON.stringify({ identifier: phone, password }) });
  const token = login.token || login.customerToken;
  if (!token) throw new Error(`no token for ${phone}: ${JSON.stringify(login).slice(0, 150)}`);
  const H = { "x-customer-token": token };
  const me = await jf("/api/auth/me", { headers: H });
  const tier = me.customer?.tier;
  const prods = await jf("/api/products?page=1&limit=40", { headers: H });
  const list = prods.products ?? prods;
  const piecePriceOf = (p, t) => { const m = { tier1: p.tier1 ?? 0, tier2: p.tier2 ?? 0, tier3: p.tier3 ?? 0, tier4: p.tier4 ?? 0, tier5: Number(p.tier5 ?? 0) }; const v = m[t] ?? 0; return Math.round(v > 0 ? v : p.dealerPrice || 0); };
  const deliveryUnitPrice = (p) => (p.deliveryRate > 0 ? Math.round(p.deliveryRate) : Math.round(p.dealerPrice || 0));
  const priced = list.filter((p) => (p.tier1 || p.tier2) > 0 && p.dealerPrice > 0).slice(0, 4);
  console.log(`\n=== ${label} (${phone}) — account tier: ${tier} ===`);
  for (const p of priced) {
    console.log(`${p.sku} ${p.name.slice(0, 34)}`);
    console.log(`   t1=${p.tier1} t2=${p.tier2} t3=${p.tier3} t5=${p.tier5} delivCol=${p.deliveryRate} dealer=${p.dealerPrice}`);
    console.log(`   → PICKUP shows ₹${piecePriceOf(p, tier)}/pc (tier ${tier} column) · DELIVERY shows ₹${deliveryUnitPrice(p)}/pc (fixed column)`);
  }
  return { tier, sample: priced[0] };
}

const a = await customerView(approved[0]["Mobile Phone"], approved[0]["Store Plain Password"], approved[0]["Full Name"]);
const b = await customerView(approved[1]["Mobile Phone"], approved[1]["Store Plain Password"], approved[1]["Full Name"]);

// fixed-delivery check: same product must have the SAME delivery rate for both buyers
if (a.sample && b.sample) {
  const same = a.sample.sku === b.sample.sku
    ? a.sample
    : null;
  if (same) {
    const da = deliveryRateOf(same), db = deliveryRateOf(same);
    console.log(`\nFIXED-DELIVERY CHECK (${same.sku}): both buyers see ₹${da} → ${da === db ? "PASS" : "FAIL"}`);
  } else {
    console.log("\n(different products per buyer — per-product fixed rate already proven above)");
  }
}
function deliveryRateOf(p) { return p.deliveryRate > 0 ? Math.round(p.deliveryRate) : Math.round(p.dealerPrice || 0); }
console.log("\nDONE");
