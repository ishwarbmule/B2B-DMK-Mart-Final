#!/usr/bin/env node
/** CONTROLLED EXPERIMENT: complete "Update information" pass (the admin button's
 *  own loop, updateOnly=true — never grows the catalog) + before/after diff.
 *  Reveals: which stale SKUs a FULL pass fixes vs which stay stale (systematic). */
import fs from "node:fs";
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

async function pullSite(H) {
  const siteRows = [];
  for (let pg = 1; ; pg++) {
    const d = await jf(`/api/admin/products?limit=100&page=${pg}`, { headers: H });
    siteRows.push(...(d.rows || []));
    if (!d.rows?.length || pg >= (d.pages || 1)) break;
  }
  return siteRows;
}
async function pullErp(H) {
  const first = await jf("/api/admin/erp-direct/data?entity=products&page=1", { headers: H });
  const total = first.total || 0;
  const rows = [];
  for (let pg = 1; pg <= Math.ceil(total / 50); pg++) {
    const d = await jf(`/api/admin/erp-direct/data?entity=products&page=${pg}`, { headers: H });
    rows.push(...(d.rows || []));
  }
  return rows;
}
function diffOf(siteRows, erpRows) {
  const erpBySku = new Map();
  for (const r of erpRows) { // LAST row wins (matches sync's write order)
    erpBySku.set(r.sku, r);
  }
  const out = new Map();
  for (const p of siteRows) {
    const e = erpBySku.get(p.sku);
    if (!e) continue;
    const diffs = [];
    if (String(p.name).trim() !== String(e.name).trim()) diffs.push(`name`);
    if (!numEq(p.dealerPrice, e.tier4Retailer)) diffs.push(`dealer db=${p.dealerPrice} erp=${e.tier4Retailer}`);
    if (!numEq(p.mrp, e.tier5Mrp)) diffs.push(`mrp db=${p.mrp} erp=${e.tier5Mrp}`);
    if (!numEq(p.deliveryRate, e.deliveryRate)) diffs.push(`delivery db=${p.deliveryRate} erp=${e.deliveryRate}`);
    if (String(p.company).trim() !== String(e.company).trim()) diffs.push(`company db="${p.company}" erp="${e.company}"`);
    if (diffs.length) out.set(p.sku, diffs.join(" | "));
  }
  return out;
}

(async () => {
  const login = await jf("/api/admin/login", { method: "POST", body: JSON.stringify({ loginId: "B2B DMK Mart", password: "1234" }) });
  const H = { authorization: `Bearer ${login.token || login.accessToken}` };

  log("── BEFORE: snapshot diff ──");
  const site0 = await pullSite(H);
  const erp0 = await pullErp(H);
  const pre = diffOf(site0, erp0);
  log(`site=${site0.length} erp=${erp0.length} mismatches=${pre.size}`);

  log("\n── RUN: full Update-information pass (updateOnly) ──");
  let pages = 0, totalUpdated = 0, totalCreated = 0, totalSkippedNew = 0;
  for (let i = 0; i < 30; i++) {
    const r = await jf("/api/admin/erp-direct/sync", { method: "POST", headers: H, body: JSON.stringify({ action: "update-info", pageSize: 300 }) });
    const p = r.products;
    pages++;
    if (p) {
      totalUpdated += p.updated || 0; totalCreated += p.created || 0; totalSkippedNew += p.newSkipped || 0;
      log(`  chunk ${pages}: seen=${p.seen} created=${p.created} updated=${p.updated} newSkipped=${p.newSkipped ?? 0} done=${p.done} offset=${p.offset}`);
      if (p.errors?.length) log("   errors:", JSON.stringify(p.errors));
      if (p.done) break;
    } else { log("  chunk:", JSON.stringify(r).slice(0, 200)); break; }
    await new Promise((s) => setTimeout(s, 1500));
  }
  log(`pass done: ${pages} chunks, ${totalUpdated} row-updates, ${totalCreated} created, ${totalSkippedNew} new SKUs left for Update Products`);

  log("\n── AFTER: re-diff ──");
  const site1 = await pullSite(H);
  const erp1 = await pullErp(H);
  const post = diffOf(site1, erp1);
  log(`site=${site1.length} erp=${erp1.length} mismatches=${post.size}`);
  const fixed = [...pre.keys()].filter((k) => !post.has(k));
  const still = [...post.keys()];
  log(`fixed by the pass: ${fixed.length}`);
  log(`STILL STALE after a complete pass: ${still.length}`);
  for (const k of still.slice(0, 50)) log(`  ${k} → ${post.get(k)}`);
  fs.writeFileSync("/home/z/my-project/scripts/erp-exp-pre.json", JSON.stringify({ pre: [...pre.entries()] }, null, 1));
  fs.writeFileSync("/home/z/my-project/scripts/erp-exp-post.json", JSON.stringify({ post: [...post.entries()] }, null, 1));
  log("\nsnapshots saved: erp-exp-pre.json / erp-exp-post.json");
})().catch((e) => { log("FATAL:", e.message); process.exit(1); });
