/**
 * FIX — restore the two-warehouse setup (DMK MART PUNE + KOLHAR WARE HOUSE).
 *
 * Root cause: erp_sync_selected_whids held ONLY the Pune godown id, so every
 * sync/apply pass deactivated the Kolhar website row and purged its stock.
 * The ERP-side truth (read-only probe): Kolhar holds 2,317 stock rows
 * (374 in-stock SKUs) — the data is real and the neon map is intact.
 *
 * Steps (all through the supported admin APIs):
 *   1. apply { ids: [kolhar, pune] }          → both godowns active again
 *   2. resync stage=warehouses                → refresh names/cities from ERP
 *   3. resync stage=stock                     → id-scoped refill (id scope
 *                                               excludes the inactive duplicate
 *                                               "Main Warehouse" godown)
 *   4. resync stage=products loop until done  → any not-yet-pulled SKUs
 *   5. PATCH Kolhar row                       → service area (nearbyCities =
 *                                               the committed KOLHAR_NEARBY
 *                                               Ahmednagar-belt list) + address
 *   6. verify                                 → 2 active warehouses, stock rows
 */
const BASE = "https://b2b-dmk-mart.vercel.app";
const KOLHAR_ERP_ID = "cmudwqdr900o8lx4soq8vl561"; // WH-MAIN · KOLHAR WARE HOUSE
const PUNE_ERP_ID = "cmwi87vk9001a3noxycid64gg";   // PDMKMAIN01 · DMK MART PUNE
const KOLHAR_WEB_ID = "cmwoihb1m0004l807v4ggvzv3";

// src/lib/maharashtra.ts KOLHAR_NEARBY — the committed Ahmednagar-belt list
const KOLHAR_NEARBY = [
  "Kolhar", "Kolhar Budruk", "Ahmednagar", "Ahmednagar MIDC", "Shrirampur", "Loni (Ahmednagar)", "Ghulewadi",
  "Rahuri", "Sangamner", "Sangamner MIDC", "Kopargaon", "Rahata", "Shirdi", "Kakadi",
  "Nevasa", "Shevgaon", "Pathardi", "Jamkhed", "Karjat (Ahmednagar)", "Shrigonda",
  "Shrigonde", "Parner", "Supa", "Supe", "Takli Dhokeshwar", "Jeur", "Kedgaon (Ahmednagar)",
  "Bhandardarah", "Akola (Ahmednagar)", "Ralegan Siddhi", "Wadner Haveli", "Warur",
];

let fails = 0;
const check = (name, ok, detail = "") => {
  console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : `  [${detail}]`));
  if (!ok) fails++;
};

const jf = async (path, opts = {}, headers = {}) => {
  const res = await fetch(BASE + path, {
    method: opts.method || "GET",
    headers: { "content-type": "application/json", ...headers },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    signal: AbortSignal.timeout(120_000),
  });
  const text = await res.text();
  let d; try { d = JSON.parse(text); } catch { d = { raw: text.slice(0, 150) }; }
  return { status: res.status, d };
};

const lg = await jf("/api/admin/login", { method: "POST", body: { loginId: "B2B DMK Mart", password: "1234" } });
const H = { authorization: `Bearer ${lg.d.token}` };
check("admin login", lg.status === 200 && !!lg.d.token);

// 1. apply the two-godown selection (flips visibility immediately)
let { status, d } = await jf("/api/admin/erp-direct/apply", { method: "POST", body: { ids: [KOLHAR_ERP_ID, PUNE_ERP_ID] } }, H);
check("1 apply both godowns", status === 200 && d.ok === true, JSON.stringify(d).slice(0, 160));

// 2. warehouse metadata sync
({ status, d } = await jf("/api/admin/erp-direct/sync", { method: "POST", body: { action: "resync", stage: "warehouses" } }, H));
const wh = d.warehouses || {};
check("2 warehouses synced", status === 200 && !d.errors?.length && wh.updated >= 1 && !wh.deactivated, JSON.stringify({ wh, errors: d.errors }).slice(0, 200));

// 3. stock refill (id-scoped)
({ status, d } = await jf("/api/admin/erp-direct/sync", { method: "POST", body: { action: "resync", stage: "stock" } }, H));
const st = d.stock || {};
console.log(`     stock: rows=${st.rows} upserted=${st.stocksUpserted}`);
check("3 stock refilled", status === 200 && !d.errors?.length && Number(st.rows) > 4000, JSON.stringify({ st, errors: d.errors }).slice(0, 200));

// 4. products pull loop (chunked; catches SKUs of Kolhar's firm not yet pulled)
let pages = 0, done = false, last = null;
while (!done && pages < 40) {
  ({ status, d } = await jf("/api/admin/erp-direct/sync", { method: "POST", body: { action: "resync", stage: "products", pageSize: 300 } }, H));
  if (status !== 200) { console.log("     products page error:", JSON.stringify(d).slice(0, 160)); break; }
  last = d.products;
  done = !!last?.done;
  pages++;
  process.stdout.write(`\r     products page ${pages} seen=${last?.productsSeen ?? 0} created=${last?.created ?? 0} done=${done}`);
}
console.log("");
check("4 products pull done", done, `pages=${pages} last=${JSON.stringify(last || {}).slice(0, 160)}`);

// 5. Kolhar service area + address
({ status, d } = await jf("/api/admin/crud/warehouses", { method: "PATCH", body: { id: KOLHAR_WEB_ID, nearbyCities: JSON.stringify(KOLHAR_NEARBY), address: "Kolhar, Ahmednagar, Maharashtra" } }, H));
check("5 Kolhar service area saved", status === 200 && d.row?.nearbyCities?.includes("Ahmednagar"), JSON.stringify(d).slice(0, 160));

// 6. verify
({ status, d } = await jf("/api/admin/warehouses", {}, H));
const wl = d.warehouses || [];
const active = wl.filter((w) => w.active);
console.log("     active warehouses:", active.map((w) => `${w.name} (${w.city}) stockRows=${w.stockRows ?? "?"}`).join(" · "));
check("6a two active warehouses", active.length === 2 && active.some((w) => /kolhar/i.test(w.name)) && active.some((w) => /pune/i.test(w.name)), JSON.stringify(wl).slice(0, 200));

const kol = active.find((w) => /kolhar/i.test(w.name));
check("6b Kolhar has stock rows", Number(kol?.stockRows ?? 0) > 1000, `stockRows=${kol?.stockRows}`);

const pub = await jf("/api/warehouses");
check("6c public pickup list shows both", (pub.d.warehouses || []).length === 2, JSON.stringify(pub.d.warehouses || pub.d).slice(0, 200));

// selection sanity — the authoritative ids now hold both godowns
const sel = await jf("/api/admin/erp-direct/selection", {}, H);
check("6d selection holds both codes", (sel.d.codes || []).length === 2 && sel.d.codes.includes("WH-MAIN") && sel.d.codes.includes("PDMKMAIN01"), JSON.stringify(sel.d.codes));

console.log("\n" + (fails ? `FAILURES: ${fails}` : "ALL PASS"));
process.exit(fails ? 1 : 0);
