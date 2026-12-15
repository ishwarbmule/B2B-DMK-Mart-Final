#!/usr/bin/env node
/** ERP sync live diagnosis — read-only against production.
 *  1. admin login
 *  2. /status → mappings, counts, cursor, last 12 sync events
 *  3. /sources → godown selection state
 *  4. /test → ERP connectivity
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
  return data;
}

(async () => {
  const login = await jf("/api/admin/login", {
    method: "POST",
    body: JSON.stringify({ loginId: "B2B DMK Mart", password: "1234" }),
  });
  const T = login.token || login.accessToken;
  const H = { authorization: `Bearer ${T}` };
  log("✓ admin login ok");

  const st = await jf("/api/admin/erp-direct/status", { headers: H });
  log("\n=== MAPPINGS ===");
  log(JSON.stringify(st.mappings, null, 1));
  log("\n=== COUNTS ===");
  log(JSON.stringify(st.counts));
  log("\n=== CURSOR ===");
  log(JSON.stringify(st.cursor, null, 1));
  log("\n=== LAST 12 SYNC EVENTS ===");
  for (const e of st.history || []) {
    log(`${e.createdAt} | ${e.action} | ${e.status} | seen=${e.productsSeen} c=${e.created} u=${e.updated} s=${e.skipped} ${e.durationMs}ms`);
    if (e.message) log(`    ${String(e.message).slice(0, 260)}`);
  }

  try {
    const src = await jf("/api/admin/erp-direct/sources", { headers: H });
    log("\n=== SOURCES (selection state) ===");
    log(JSON.stringify({ configured: src.configured, ids: src.ids, godownsShown: (src.godowns || src.warehouses || []).length }, null, 1));
    const gds = src.godowns || src.warehouses || [];
    for (const g of gds.slice(0, 25)) {
      log(`  id=${g.erpId ?? g.id} code=${g.code} name=${g.name} selected=${g.selected ?? g.ticked ?? "?"} firm=${g.firm ?? g.company ?? "?"}`);
    }
  } catch (e) { log("sources failed:", e.message); }

  try {
    const t = await jf("/api/admin/erp-direct/test", { headers: H });
    log("\n=== ERP CONNECTIVITY TEST ===");
    log(JSON.stringify(t, null, 1).slice(0, 1200));
  } catch (e) { log("test failed:", e.message); }
})().catch((e) => { log("FATAL:", e.message); process.exit(1); });
