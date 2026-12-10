/**
 * FULL SITE CRAWL — every page + link, production.
 *  1. key storefront pages + buyer APIs (status + error markers)
 *  2. sitemap.xml → EVERY listed URL (products/brands/pages) fetched & checked
 *  3. admin surfaces: portal login page, ERP-direct health, warehouses API
 * Reports any non-200 / client-error marker / empty page. Exit 1 on any failure.
 */
const BASE = "https://b2b-dmk-mart.vercel.app";
let fails = 0, checked = 0;
const bad = [];

// buyer identity — some buyer APIs are buyer-only by design (401 anonymous is correct)
const rows = (await import("/home/z/my-project/scripts/customer-master-rows.json", { with: { type: "json" } })).default;
const pw = (phone) => rows.find((r) => r["Mobile Phone"] === phone)["Store Plain Password"];
const custTok = await fetch(BASE + "/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ identifier: "8669141645", password: pw("8669141645") }) }).then((r) => r.json()).then((d) => d.token);

const checkUrl = async (url, label = "", headers = {}) => {
  try {
    const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(45_000), headers });
    const text = await res.text().catch(() => "");
    checked++;
    const okStatus = [200, 307, 308].includes(res.status);
    const errMarker = /Application error|a client-side exception has occurred/i.test(text);
    const smallFile = /robots\.txt|sitemap\.xml/.test(url); // small text files are fine
    const empty = res.status === 200 && !smallFile && text.trim().length < 500 && !url.includes("/api/");
    if (!okStatus || errMarker || empty) {
      fails++;
      bad.push(`${res.status}${errMarker ? "+JS-ERROR" : ""}${empty ? "+EMPTY" : ""} ${url} ${label}`.trim());
      console.log("FAIL", res.status, errMarker ? "+JS-ERROR" : "", empty ? "+EMPTY" : "", url);
    }
    return res.status;
  } catch (e) {
    checked++; fails++;
    bad.push(`FETCH-ERR ${url} ${e.message}`);
    console.log("FAIL FETCH", url, e.message);
    return 0;
  }
};

// 1. key pages
const PAGES = ["/", "/login", "/forgot-password", "/warehouse", "/salesteam", "/catalog", "/brands", "/account", "/choose-warehouse", "/admin", "/home", "/home-2", "/sitemap.xml", "/robots.txt"];
for (const p of PAGES) await checkUrl(BASE + p, "key-page");

// 2. key public APIs (buyer-scoped ones get the test buyer's token)
const APIS = ["/api/catalog", "/api/categories", "/api/warehouses", "/api/site-settings"];
for (const p of APIS) await checkUrl(BASE + p, "api");
await checkUrl(BASE + "/api/products?limit=3&sort=name-asc", "api-buyer", { "x-customer-token": custTok });

// 3. sitemap — every URL
const sm = await fetch(BASE + "/sitemap.xml").then((r) => r.text());
const locs = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
console.log(`sitemap URLs: ${locs.length}`);
const CONC = 12;
let idx = 0;
const workers = Array.from({ length: CONC }, async () => {
  while (idx < locs.length) {
    const u = locs[idx++];
    await checkUrl(decodeURIComponent(u), "sitemap");
  }
});
await Promise.all(workers);

// 4. admin authed surfaces
const lg = await fetch(BASE + "/api/admin/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ loginId: "B2B DMK Mart", password: "1234" }) }).then((r) => r.json());
const H = { authorization: `Bearer ${lg.token}` };
checked++;
if (!lg.token) { fails++; console.log("FAIL admin login"); }
const ADMIN_APIS = ["/api/admin/crud/warehouses", "/api/admin/erp-direct/status", "/api/admin/erp-direct/selection", "/api/admin/products?limit=3", "/api/admin/orders?limit=3", "/api/admin/settings"];
for (const p of ADMIN_APIS) {
  const res = await fetch(BASE + p, { headers: H, signal: AbortSignal.timeout(45_000) });
  checked++;
  if (res.status !== 200) { fails++; console.log("FAIL", res.status, p); }
}

console.log(`\nchecked=${checked} failures=${fails}`);
if (bad.length) console.log("FAILURES:\n" + bad.slice(0, 30).join("\n"));
console.log(fails ? "RESULT: FAIL" : "RESULT: ALL CLEAN");
process.exit(fails ? 1 : 0);
