#!/usr/bin/env node
/** Inspect: 1) ERP Product table columns; 2) duplicate-SKU rows for sample SKUs;
 *  3) where sample mismatch SKUs sit in the sku ordering (cursor correlation). */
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

  // 1. ERP Product columns
  try {
    const cols = await jf("/api/admin/erp-direct/columns?table=Product", { headers: H });
    const list = cols.columns || cols.fields || cols;
    log("=== ERP Product TABLE COLUMNS ===");
    for (const c of (Array.isArray(list) ? list : [])) log(`  ${c.field || c.name || c.column} :: ${c.type || c.dataType || "?"}`);
  } catch (e) { log("columns failed:", e.message); }

  // 2. duplicate rows for sample SKUs
  for (const sku of ["PARIWA0223", "PARIWA0221", "HIMHIM0012"]) {
    const d = await jf(`/api/admin/erp-direct/data?entity=products&q=${encodeURIComponent(sku)}`, { headers: H });
    log(`\n=== ERP rows for ${sku} (found ${d.rows?.length}) ===`);
    for (const r of d.rows || []) {
      log(`  id=${r.id} firmId=${r.firmId} company=${JSON.stringify(r.company)} tier4=${r.tier4Retailer} tier5=${r.tier5Mrp} delivery=${r.deliveryRate} stockQty=${r.stockQuantity} name=${JSON.stringify(r.name).slice(0, 60)}`);
    }
  }

  // 3. position of mismatch SKUs in the sku ordering
  const probes = ["PHDPOLY0008", "PHDPOLY0001", "SKYFUR0046", "SKYFUR0041"];
  for (const sku of probes) {
    const d = await jf(`/api/admin/erp-direct/data?entity=products&q=${encodeURIComponent(sku)}`, { headers: H });
    for (const r of d.rows || []) {
      log(`\nprobe ${sku}: id=${r.id} delivery=${r.deliveryRate} stock=${r.stockQuantity}`);
    }
  }
})().catch((e) => { log("FATAL:", e.message); process.exit(1); });
