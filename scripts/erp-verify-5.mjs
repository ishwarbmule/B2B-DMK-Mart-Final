#!/usr/bin/env node
/** Verify the still-stale SKUs: DB company/syncSource + ALL ERP rows via search. */
const BASE = "https://b2b-dmk-mart.vercel.app";
const log = (...a) => console.log(...a);
async function jf(url, opts = {}) {
  const res = await fetch(BASE + url, { ...opts, headers: { "content-type": "application/json", ...(opts.headers || {}) }, cache: "no-store" });
  const t = await res.text();
  let d; try { d = JSON.parse(t); } catch { d = t.slice(0, 300); }
  if (!res.ok) throw new Error(`${url} → ${res.status}: ${typeof d === "string" ? d : JSON.stringify(d).slice(0, 200)}`);
  return d;
}

(async () => {
  const login = await jf("/api/admin/login", { method: "POST", body: JSON.stringify({ loginId: "B2B DMK Mart", password: "1234" }) });
  const H = { authorization: `Bearer ${login.token || login.accessToken}` };

  for (const sku of ["PHDPOLY0010", "PHDPOLY0001", "PARIWA0076", "PARIWA0226"]) {
    const adm = await jf(`/api/admin/products?limit=5&q=${encodeURIComponent(sku)}`, { headers: H });
    for (const p of (adm.rows || []).filter((x) => x.sku === sku)) {
      log(`${sku}: DB company=${JSON.stringify(p.company)} syncSource=${p.syncSource} active=${p.active} activeSource=${p.activeSource} dealer=${p.dealerPrice} mrp=${p.mrp} delivery=${p.deliveryRate} brand=${p.brand?.name ?? "-"}`);
    }
    const erp = await jf(`/api/admin/erp-direct/data?entity=products&q=${encodeURIComponent(sku)}`, { headers: H });
    for (const r of erp.rows || []) {
      log(`   ERP row: company=${JSON.stringify(r.company)} tier4=${r.tier4Retailer} tier5=${r.tier5Mrp} delivery=${r.deliveryRate} name=${JSON.stringify(r.name).slice(0, 50)}`);
    }
    log("");
  }
})().catch((e) => { log("FATAL:", e.message); process.exit(1); });
