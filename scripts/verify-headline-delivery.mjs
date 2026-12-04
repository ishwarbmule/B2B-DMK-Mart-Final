/**
 * Read-only prod verification — the HEADLINE price rule as a real buyer sees it.
 * Owner rule: the BIG price on every product card (home page + everywhere) is the
 * product's FIXED delivery-rate column; the Pickup row stays the buyer's tier price.
 *
 *  1. login a real approved customer → session cookie
 *  2. GET /api/products with the session → pick products where deliveryRate ≠ tier2
 *     price (so the two are distinguishable in markup)
 *  3. GET / (home page SSR HTML) with the session cookie
 *  4. for each picked product find its card in the HTML and extract:
 *       - the BIG headline price  (span.text-lg.font-extrabold…)
 *       - the Pickup row price    (row after the Store icon)
 *     assert: headline === formatINR(deliveryRate) · pickup === tier price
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
const phone = process.argv[2] ?? approved[0]?.["Mobile Phone"];
const password = process.argv[3] ?? approved[0]?.["Store Plain Password"];
if (!phone || !password) throw new Error("no test customer available");

const loginRes = await fetch(BASE + "/api/auth/login", {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ identifier: phone, password }), cache: "no-store",
});
if (!loginRes.ok) throw new Error(`login failed ${loginRes.status}`);
const login = await loginRes.json().catch(() => ({}));
const token = login.token || login.customerToken;
if (!token) throw new Error("no token from login");
// capture the session cookie (dmk_sess) from Set-Cookie
const setCookie = loginRes.headers.get("set-cookie") ?? "";
const sess = (setCookie.match(/dmk_sess=[^;]+/) ?? [])[0] ?? "";
console.log(`login OK — ${phone} · session cookie ${sess ? "captured" : "MISSING (will use token header only)"}`);

const me = await jf("/api/auth/me", { headers: { "x-customer-token": token } });
const tier = me.customer?.tier ?? "tier2";
console.log(`account tier: ${tier}`);

const prods = await jf("/api/products?page=1&limit=60", { headers: { "x-customer-token": token } });
const list = prods.products ?? prods;
const fmt = (n) => "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 });
const tierCol = (p, t) => ({ tier1: p.tier1 ?? 0, tier2: p.tier2 ?? 0, tier3: p.tier3 ?? 0, tier4: p.tier4 ?? 0, tier5: Number(p.tier5 ?? 0) }[t] ?? 0);
const pickup = (p) => { const v = tierCol(p, tier); return Math.round(v > 0 ? v : p.dealerPrice || 0); };
const delivery = (p) => (p.deliveryRate > 0 ? Math.round(p.deliveryRate) : Math.round(p.dealerPrice || 0));

// products where the headline (delivery) and pickup (tier) prices DIFFER → distinguishable
const targets = list
  .filter((p) => p.name && delivery(p) !== pickup(p))
  .slice(0, 3);
if (!targets.length) throw new Error("no product with deliveryRate ≠ tier price found in first 60");
console.log(`targets: ${targets.map((p) => p.sku).join(", ")}`);

const homeRes = await fetch(BASE + "/", {
  headers: { cookie: sess || `x=1`, "x-customer-token": token }, cache: "no-store", redirect: "follow",
});
const html = await homeRes.text();
console.log(`GET / → ${homeRes.status} · ${html.length} bytes`);

let pass = 0, fail = 0;
for (const p of targets) {
  // find the card that contains this product's name, then look ahead for the prices
  const nameIdx = html.indexOf(p.name.slice(0, 40));
  if (nameIdx < 0) { console.log(`⚠ ${p.sku}: name not found in home SSR HTML (may be below the fold / different rail)`); continue; }
  const card = html.slice(Math.max(0, nameIdx - 400), nameIdx + 2200);
  const big = (card.match(/text-lg font-extrabold tracking-tight text-gray-900 sm:text-xl">([^<]+)</) ?? [])[1];
  const pickupShown = (card.match(/Pickup<\/span>[\s\S]*?>(₹[\d,\.]+)</) ?? [])[1];
  const delivShown = (card.match(/Delivery<\/span>[\s\S]*?>(₹[\d,\.]+)</) ?? [])[1];
  const wantBig = fmt(delivery(p));
  const wantPickup = fmt(pickup(p));
  const okBig = big === wantBig, okPickup = pickupShown === wantPickup, okDeliv = delivShown === wantBig;
  if (okBig && okPickup && okDeliv) pass++; else fail++;
  console.log(`${okBig && okPickup && okDeliv ? "PASS" : "FAIL"} ${p.sku} ${p.name.slice(0, 30)}`);
  console.log(`   headline: shown=${big} want=${wantBig} (deliveryRate column ${p.deliveryRate}) ${okBig ? "✓" : "✗"}`);
  console.log(`   pickup:   shown=${pickupShown} want=${wantPickup} (tier ${tier} column ${tierCol(p, tier)}) ${okPickup ? "✓" : "✗"}`);
  console.log(`   delivery: shown=${delivShown} want=${wantBig} ${okDeliv ? "✓" : "✗"}`);
}
console.log(`\n${fail === 0 && pass > 0 ? "ALL CHECKS PASSED" : "CHECKS FAILED"} — pass=${pass} fail=${fail}`);
process.exit(fail === 0 && pass > 0 ? 0 : 1);
