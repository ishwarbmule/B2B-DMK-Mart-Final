#!/usr/bin/env node
/** POST-DEPLOY VERIFICATION: complete Update-information pass with the fixed
 *  engine, then verify the known-stale SKUs got the ERP's current values. */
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

  log("── RUN: full Update-information pass (fixed engine) ──");
  let pages = 0, totalUpdated = 0, totalCreated = 0, newSkipped = 0;
  const t0 = Date.now();
  for (let i = 0; i < 40; i++) {
    const r = await jf("/api/admin/erp-direct/sync", { method: "POST", headers: H, body: JSON.stringify({ action: "update-info", pageSize: 300 }) });
    const p = r.products;
    pages++;
    if (p) {
      totalUpdated += p.updated || 0; totalCreated += p.created || 0; newSkipped += p.newSkipped || 0;
      log(`  chunk ${pages} (${Math.round((Date.now() - t0) / 1000)}s): seen=${p.seen} created=${p.created} updated=${p.updated} newSkipped=${p.newSkipped ?? 0} done=${p.done} offset=${p.offset}${p.errors?.length ? " errors=" + JSON.stringify(p.errors.slice(0, 2)) : ""}`);
      if (p.done) break;
    } else { log("  unexpected:", JSON.stringify(r).slice(0, 200)); break; }
    await new Promise((s) => setTimeout(s, 1200));
  }
  log(`pass done: ${pages} chunks, ${totalUpdated} row-updates, ${totalCreated} created, ${newSkipped} new SKUs not added`);

  log("\n── VERIFY: known-stale SKUs vs their ERP winner rows ──");
  const targets = ["PHDPOLY0010", "PHDPOLY0001", "PHDPOLY0007", "PHDPOLY0002", "PHDPOLY0006", "PARIWA0076", "PARIWA0226", "PARIWA0223", "HIMHIM0012"];
  for (const sku of targets) {
    const adm = await jf(`/api/admin/products?limit=5&q=${encodeURIComponent(sku)}`, { headers: H });
    const p = (adm.rows || []).find((x) => x.sku === sku);
    const erp = await jf(`/api/admin/erp-direct/data?entity=products&q=${encodeURIComponent(sku)}`, { headers: H });
    const erpRows = erp.rows || [];
    const priced = erpRows.filter((r) => Number(r.tier4Retailer) > 0);
    const win = priced.length ? priced.reduce((a, b) => (String(b.id) > String(a.id) ? b : a)) : erpRows[erpRows.length - 1];
    if (!p || !win) { log(`${sku}: site=${!!p} erpRows=${erpRows.length} — SKIP`); continue; }
    const okD = numEq(p.dealerPrice, win.tier4Retailer);
    const okM = numEq(p.mrp, win.tier5Mrp);
    const okDel = numEq(p.deliveryRate, win.deliveryRate);
    const okN = String(p.name).trim() === String(win.name).trim();
    log(`${sku}: dealer ${okD ? "=" : `≠ db=${p.dealerPrice} erp=${win.tier4Retailer}`} | mrp ${okM ? "=" : `≠ db=${p.mrp} erp=${win.tier5Mrp}`} | delivery ${okDel ? "=" : `≠ db=${p.deliveryRate} erp=${win.deliveryRate}`} | name ${okN ? "=" : `≠ db="${p.name}" erp="${win.name}"`} | erpRows=${erpRows.length}`);
  }

  log("\n── VERIFY: mirror + cursor reset ──");
  const st = await jf("/api/admin/erp-direct/status", { headers: H });
  log("cursor:", JSON.stringify(st.cursor));
})().catch((e) => { log("FATAL:", e.message); process.exit(1); });
