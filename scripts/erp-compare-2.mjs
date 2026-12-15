#!/usr/bin/env node
/** ERP vs DB vs site — end-to-end value comparison for sample products.
 *  Read-only. Answers: where does "new ERP data" stop on its way to the screen?
 *  1. admin login
 *  2. GET /api/admin/erp-direct/data (live ERP rows via the mapped read)
 *  3. GET /api/admin/products (what the admin panel lists)
 *  4. GET /api/products (what the customer app/site lists)
 *  → compare a few SKUs field by field.
 */
const BASE = "https://b2b-dmk-mart.vercel.app";
const log = (...a) => console.log(...a);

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
  return { data, headers: Object.fromEntries(res.headers) };
}

(async () => {
  const login = await jf("/api/admin/login", {
    method: "POST",
    body: JSON.stringify({ loginId: "B2B DMK Mart", password: "1234" }),
  });
  const T = login.data.token || login.data.accessToken;
  const H = { authorization: `Bearer ${T}` };
  log("✓ admin login ok");

  // full mapping
  const map = await jf("/api/admin/erp-direct/mapping", { headers: H });
  log("\n=== FULL PRODUCTS MAPPING ===");
  log(JSON.stringify(map.data, null, 1).slice(0, 2000));

  // live ERP rows (the admin data browser read — same query the sync uses)
  const erpData = await jf("/api/admin/erp-direct/data?table=Product&limit=5&offset=0", { headers: H });
  log("\n=== ERP LIVE ROWS (first page via mapped read) ===");
  const erpRows = erpData.data.rows || erpData.data.data || erpData.data.items || [];
  log("row count:", erpRows.length, "| keys:", erpRows[0] ? Object.keys(erpRows[0]).join(",") : "(none)");
  for (const r of erpRows.slice(0, 3)) log(JSON.stringify(r).slice(0, 500));
  log("response headers:", JSON.stringify(erpData.headers));

  // admin panel products list (what admin sees)
  const adm = await jf("/api/admin/products?page=1&pageSize=5", { headers: H }).catch((e) => ({ data: e.message, headers: {} }));
  log("\n=== ADMIN PANEL PRODUCTS (first 3) ===");
  const admRows = adm.data?.products || adm.data?.items || (Array.isArray(adm.data) ? adm.data : []);
  for (const p of admRows.slice(0, 3)) {
    log(JSON.stringify({ sku: p.sku, name: p.name, dealerPrice: p.dealerPrice, basePrice: p.basePrice, mrp: p.mrp, deliveryRate: p.deliveryRate, stock: p.stock, lastSyncedAt: p.lastSyncedAt, updatedAt: p.updatedAt }).slice(0, 400));
  }

  // customer-facing products API
  const pub = await jf("/api/products?page=1&pageSize=5", { headers: H }).catch((e) => ({ data: e.message, headers: {} }));
  log("\n=== PUBLIC /api/products (first 3) ===");
  const pubRows = pub.data?.products || pub.data?.items || (Array.isArray(pub.data) ? pub.data : []);
  for (const p of pubRows.slice(0, 3)) {
    log(JSON.stringify({ sku: p.sku, name: p.name, pickup: p.pickup ?? p.pickupPrice ?? p.dealerPrice, delivery: p.delivery ?? p.deliveryRate ?? p.deliveryPrice, mrp: p.mrp, stock: p.stock }).slice(0, 400));
  }
  log("cache headers:", JSON.stringify({ cc: pub.headers["cache-control"], vc: pub.headers["x-vercel-cache"], age: pub.headers.age }));
})().catch((e) => { log("FATAL:", e.message); process.exit(1); });
