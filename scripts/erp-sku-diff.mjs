#!/usr/bin/env node
/** ERP ↔ DB ↔ customer-API value diff for real site products.
 *  Answers exactly where the owner's "new ERP data" stops. Read-only. */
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
  return data;
}
const n = (v) => (v === null || v === undefined || v === "" ? null : Number(v));

(async () => {
  const login = await jf("/api/admin/login", { method: "POST", body: JSON.stringify({ loginId: "B2B DMK Mart", password: "1234" }) });
  const H = { authorization: `Bearer ${login.token || login.accessToken}` };

  // real site products (skip excluded SKUs server-side already)
  const adm = await jf("/api/admin/products?limit=12&status=active", { headers: H });
  const rows = adm.rows || [];
  log(`site products fetched: ${rows.length} of total ${adm.total}`);

  for (const p of rows) {
    // ERP live row(s) for this SKU (data browser search)
    const erp = await jf(`/api/admin/erp-direct/data?entity=products&q=${encodeURIComponent(p.sku)}`, { headers: H });
    const erpRows = erp.rows || [];
    if (!erpRows.length) {
      log(`\n${p.sku}: NO ERP ROW FOUND`);
      continue;
    }
    const e = erpRows[0];
    const d = (label, a, b) => {
      const na = typeof a === "number" ? a : n(a);
      const nb = typeof b === "number" ? b : n(b);
      const eq = String(a ?? "") === String(b ?? "");
      return `${label}: ${eq ? "=" : "≠"} [db=${JSON.stringify(a)} erp=${JSON.stringify(b)}]${eq ? "" : "  <<<"}`;
    };
    log(`\n=== ${p.sku} (${erpRows.length} ERP row(s)) ===`);
    log(` name  ${p.name === e.name ? "=" : "≠"} [db=${JSON.stringify(p.name).slice(0, 60)} erp=${JSON.stringify(e.name).slice(0, 60)}]`);
    log(` ${d("dealer", p.dealerPrice, e.tier4Retailer)}`);
    log(` ${d("mrp    ", p.mrp, e.tier5Mrp)}`);
    log(` ${d("deliv  ", p.deliveryRate, e.deliveryRate)}`);
    log(` ${d("stock  ", p.stock, e.stockQuantity)}`);
    log(` lastSyncedAt=${p.lastSyncedAt} updatedAt=${p.updatedAt} syncSource=${p.syncSource} activeSource=${p.activeSource ?? "?"}`);
    if (erpRows.length > 1) log(` ⚠ ${erpRows.length} ERP rows share this SKU:`);
    for (const r2 of erpRows.slice(1, 4)) {
      log(`   other row: company=${JSON.stringify(r2.company)} tier4=${r2.tier4Retailer} tier5=${r2.tier5Mrp} delivery=${r2.deliveryRate}`);
    }
  }
})().catch((e) => { log("FATAL:", e.message); process.exit(1); });
