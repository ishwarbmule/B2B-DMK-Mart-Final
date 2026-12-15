#!/usr/bin/env node
/** FINAL SPOT CHECK: random site products vs the ERP winner row (priced-first,
 *  then newest id) read via the per-SKU search (no pagination drift). */
const BASE = "https://b2b-dmk-mart.vercel.app";
const log = (...a) => console.log(...a);
async function jf(url, opts = {}) {
  const res = await fetch(BASE + url, { ...opts, headers: { "content-type": "application/json", ...(opts.headers || {}) }, cache: "no-store" });
  const t = await res.text();
  let d; try { d = JSON.parse(t); } catch { d = t.slice(0, 300); }
  if (!res.ok) throw new Error(`${url} → ${res.status}: ${typeof d === "string" ? d : JSON.stringify(d).slice(0, 200)}`);
  return d;
}
const numEq = (a, b) => Number(a ?? 0) === Number(b ?? 0);

(async () => {
  const login = await jf("/api/admin/login", { method: "POST", body: JSON.stringify({ loginId: "B2B DMK Mart", password: "1234" }) });
  const H = { authorization: `Bearer ${login.token || login.accessToken}` };

  // deterministic random sample across the whole catalog: pages from the admin products API
  let ok = 0, bad = 0, checked = 0;
  for (let round = 0; round < 24; round++) {
    const pg = 1 + Math.floor(Math.random() * 46);
    const d = await jf(`/api/admin/products?limit=10&page=${pg}`, { headers: H });
    const p = (d.rows || [])[Math.floor(Math.random() * (d.rows || []).length)];
    if (!p) continue;
    const erp = await jf(`/api/admin/erp-direct/data?entity=products&q=${encodeURIComponent(p.sku)}`, { headers: H });
    const rows = (erp.rows || []).filter((r) => String(r.sku).trim() === p.sku); // exact SKU only
    if (!rows.length) continue;
    const priced = rows.filter((r) => Number(r.tier4Retailer) > 0);
    const win = priced.length ? priced.reduce((a, b) => (String(b.id) > String(a.id) ? b : a)) : rows[rows.length - 1];
    checked++;
    const diffs = [];
    if (!numEq(p.dealerPrice, win.tier4Retailer)) diffs.push(`dealer db=${p.dealerPrice} erp=${win.tier4Retailer}`);
    if (!numEq(p.mrp, win.tier5Mrp)) diffs.push(`mrp db=${p.mrp} erp=${win.tier5Mrp}`);
    if (!numEq(p.deliveryRate, win.deliveryRate)) diffs.push(`delivery db=${p.deliveryRate} erp=${win.deliveryRate}`);
    if (String(p.name).trim() !== String(win.name).trim()) diffs.push(`name`);
    if (String(p.company).trim() !== String(win.company).trim()) diffs.push(`company`);
    if (diffs.length) { bad++; log(`✗ ${p.sku} (erpRows=${rows.length}, priced=${priced.length}): ${diffs.join(" | ")}`); }
    else ok++;
  }
  log(`\nSPOT CHECK: ${ok}/${checked} products exactly match their ERP winner row`);
})().catch((e) => { log("FATAL:", e.message); process.exit(1); });
