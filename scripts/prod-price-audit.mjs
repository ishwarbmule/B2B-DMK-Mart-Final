/**
 * Read-only prod audit — tier1-5 & deliveryRate coverage/decimals.
 * Decides whether the pricing engine needs last-resort fallbacks.
 */
const BASE = "https://b2b-dmk-mart.vercel.app";

async function jf(url, opts = {}) {
  const res = await fetch(BASE + url, {
    ...opts,
    headers: { "content-type": "application/json", ...(opts.headers || {}) },
    cache: "no-store",
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text.slice(0, 400); }
  if (!res.ok) throw new Error(`${url} → ${res.status}: ${typeof data === "string" ? data : JSON.stringify(data).slice(0, 300)}`);
  return data;
}

const login = await jf("/api/admin/login", {
  method: "POST",
  body: JSON.stringify({ loginId: "B2B DMK Mart", password: "1234" }),
});
const T = login.token || login.accessToken;

// pull products (admin products endpoint: page + limit, max 100/page)
let products = [];
for (let page = 1; page <= 150; page++) {
  const d = await jf(`/api/admin/products?page=${page}&limit=100`, { headers: { authorization: `Bearer ${T}` } });
  const rows = d.products ?? d.items ?? d.rows ?? (Array.isArray(d) ? d : []);
  products = products.concat(rows);
  if (rows.length < 100) break;
}
console.log("total products pulled:", products.length);

const n = (v) => Number(v) || 0;
const isInt = (v) => Number.isInteger(n(v));
let stats = { tier1: 0, tier2: 0, tier3: 0, tier4: 0, tier5: 0, deliveryRate: 0, dealerPrice: 0 };
let decimals = { tier1: 0, tier2: 0, tier3: 0, tier4: 0, tier5: 0, deliveryRate: 0 };
let allTiersSet = 0, noDelivery = [], sampleDecimal = [];
for (const p of products) {
  const t = { tier1: n(p.tier1), tier2: n(p.tier2), tier3: n(p.tier3), tier4: n(p.tier4), tier5: n(p.tier5), deliveryRate: n(p.deliveryRate), dealerPrice: n(p.dealerPrice) };
  for (const k of Object.keys(stats)) {
    if (t[k] > 0) stats[k]++;
    if (t[k] > 0 && !isInt(t[k])) { decimals[k]++; if (sampleDecimal.length < 8) sampleDecimal.push({ sku: p.sku, name: (p.name || "").slice(0, 40), [k]: t[k] }); }
  }
  if (t.tier1 > 0 && t.tier2 > 0 && t.tier3 > 0 && t.tier4 > 0 && t.tier5 > 0) allTiersSet++;
  if (t.deliveryRate <= 0 && noDelivery.length < 6) noDelivery.push({ sku: p.sku, name: (p.name || "").slice(0, 40), tier2: t.tier2 });
}
console.log("coverage (>0):", stats);
console.log("all 5 tiers set:", allTiersSet);
console.log("decimal counts:", decimals);
console.log("decimal samples:", JSON.stringify(sampleDecimal, null, 1));
console.log("deliveryRate missing samples:", JSON.stringify(noDelivery, null, 1));
