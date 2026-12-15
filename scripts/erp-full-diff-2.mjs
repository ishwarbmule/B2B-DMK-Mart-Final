#!/usr/bin/env node
/** FULL CATALOG DIFF via live site APIs only (sandbox cannot reach 3306).
 *  ERP rows: /api/admin/erp-direct/data (the same read the sync uses, 50/page)
 *  DB rows:  /api/admin/products (100/page)
 *  → every SKU where the website still differs from the ERP. Read-only. */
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

  // ── ERP: all rows via the data browser ──
  const firstPage = await jf("/api/admin/erp-direct/data?entity=products&page=1", { headers: H });
  const total = firstPage.total || 0;
  log(`ERP total rows (mapped read): ${total}`);
  const erpRows = [];
  const pages = Math.ceil(total / 50);
  for (let pg = 1; pg <= pages; pg++) {
    const d = await jf(`/api/admin/erp-direct/data?entity=products&page=${pg}`, { headers: H });
    erpRows.push(...(d.rows || []));
    if (pg % 20 === 0) log(`  erp pages ${pg}/${pages}`);
  }
  log(`ERP rows pulled: ${erpRows.length}`);

  // ── site: all products ──
  const siteRows = [];
  for (let pg = 1; ; pg++) {
    const d = await jf(`/api/admin/products?limit=100&page=${pg}`, { headers: H });
    siteRows.push(...(d.rows || []));
    if (!d.rows?.length || pg >= (d.pages || 1)) break;
  }
  log(`site rows pulled: ${siteRows.length}`);

  const erpBySkuFirst = new Map();
  const erpSkuCounts = new Map();
  for (const r of erpRows) {
    erpSkuCounts.set(r.sku, (erpSkuCounts.get(r.sku) || 0) + 1);
    if (!erpBySkuFirst.has(r.sku)) erpBySkuFirst.set(r.sku, r);
  }
  const erpBySkuLast = new Map();
  for (const r of erpRows) erpBySkuLast.set(r.sku, r);

  const numEq = (a, b) => Number(a ?? 0) === Number(b ?? 0);
  const mism = [];
  let missingInErp = 0;
  for (const p of siteRows) {
    const e = erpBySkuFirst.get(p.sku);
    if (!e) { missingInErp++; continue; }
    const el = erpBySkuLast.get(p.sku);
    const diffs = [];
    if (String(p.name).trim() !== String(e.name).trim()) diffs.push(`name db="${p.name}" erp="${e.name}"`);
    if (!numEq(p.dealerPrice, e.tier4Retailer)) diffs.push(`dealer db=${p.dealerPrice} erp=${e.tier4Retailer}`);
    if (!numEq(p.mrp, e.tier5Mrp)) diffs.push(`mrp db=${p.mrp} erp=${e.tier5Mrp}`);
    if (!numEq(p.deliveryRate, e.deliveryRate)) diffs.push(`delivery db=${p.deliveryRate} erp=${e.deliveryRate}`);
    if (!numEq(p.stock, e.stockQuantity)) diffs.push(`stock db=${p.stock} erp=${e.stockQuantity}`);
    if (String(p.company).trim() !== String(e.company).trim()) diffs.push(`company db="${p.company}" erp="${e.company}"`);
    const lastDiff = el && (el !== e) ? (numEq(p.dealerPrice, el.tier4Retailer) && numEq(p.mrp, el.tier5Mrp) ? "" : " (matches LAST dup row)" ) : "";
    if (diffs.length) mism.push({ sku: p.sku, diffs, nErp: erpSkuCounts.get(p.sku), lastDiff });
  }

  log(`\n=== DIFF RESULT ===`);
  log(`site SKUs with NO ERP row: ${missingInErp}`);
  log(`ERP SKUs duplicated across rows: ${[...erpSkuCounts.values()].filter((c) => c > 1).length}`);
  log(`site products MISMATCHING ERP (vs first row): ${mism.length}`);
  for (const m of mism.slice(0, 40)) log(`  ${m.sku} (erpRows:${m.nErp})${m.lastDiff} → ${m.diffs.join(" | ")}`);
  if (mism.length > 40) log(`  … and ${mism.length - 40} more`);
})().catch((e) => { log("FATAL:", e.message); process.exit(1); });
