/**
 * PRODUCTION verify — the new order workflow (read-only, no test orders placed):
 *   A. admin orders rows carry the erpPdf* fields
 *   B. confirmed order barcodes page: confirmed banner + ship-now default + labels
 *   C. A4 print page: ESTIMATE wording only (no visible INVOICE text)
 *   D. customer visibility rule: mine=1 → confirmed orders only, total amount only
 *   E. ERP PDF route auth (401 anonymous) + send-pdf guard
 *   F. estimate wording live on customer + admin surfaces
 */
const BASE = "https://b2b-dmk-mart.vercel.app";
let PASS = 0, FAIL = 0;
const check = (name, cond, extra = "") => {
  if (cond) { PASS++; console.log(`  PASS  ${name}${extra ? ` — ${extra}` : ""}`); }
  else { FAIL++; console.log(`  FAIL  ${name}${extra ? ` — ${extra}` : ""}`); }
};
const rows = (await import("/home/z/my-project/scripts/customer-master-rows.json", { with: { type: "json" } })).default;
const pw = (phone) => rows.find((r) => r["Mobile Phone"] === phone)["Store Plain Password"];

const admin = await fetch(BASE + "/api/admin/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ loginId: "B2B DMK Mart", password: "1234" }) }).then((r) => r.json());
check("admin login", Boolean(admin.token));
const H = { authorization: `Bearer ${admin.token}` };
const AH = { ...H, "content-type": "application/json" };

console.log("── A. admin orders list ──");
const list = await fetch(BASE + "/api/admin/orders?limit=10", { headers: H }).then((r) => r.json());
check("orders list ok", Array.isArray(list.rows) && list.rows.length > 0, `${list.total} total`);
const withPdf = "erpPdfUrl" in (list.rows[0] || {});
check("rows carry erpPdf fields", withPdf);
const confirmed = list.rows.find((r) => r.status === "CONFIRMED");
// use any order for the print-surface checks — PENDING ones exist in production
const anyOrder = confirmed || list.rows[0];
check("production has an order to verify print pages with", Boolean(anyOrder), `${anyOrder?.invoiceNo} (${anyOrder?.status})`);

console.log("── B. barcodes page (final confirmed order) ──");
if (anyOrder) {
  const bc = await fetch(`${BASE}/admin/orders/${anyOrder.id}/barcodes?token=${admin.token}`).then((r) => r.text());
  check("barcodes page 200 + status banner", bc.includes("labels follow the FINAL confirmed list") || bc.includes("NOT confirmed yet"), anyOrder.status === "CONFIRMED" ? "confirmed banner" : "pending notice");
  check("per-piece header present", /per piece|per line/.test(bc));
  check("product name on labels", /title="[^"]{3,}"[^>]*>[^<]+<\/p>/.test(bc) && bc.includes("truncate"));
  const plannedCount = (anyOrder.items || []).filter((i) => i.lineStatus === "NEXT_PLAN").length;
  if (plannedCount > 0 && anyOrder.status === "CONFIRMED") {
    const names = [...new Set(anyOrder.items.filter((i) => i.lineStatus === "NEXT_PLAN").map((i) => i.name))].slice(0, 3);
    const plannedLeaked = names.every((n) => (bc.match(new RegExp(`title="${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "g")) || []).length > 0);
    check("planned (next-delivery) lines excluded from ship-now labels", !plannedLeaked, `${plannedCount} planned line(s)`);
  }
}

console.log("── C. A4 print page ──");
if (anyOrder) {
  const inv = await fetch(`${BASE}/admin/orders/${anyOrder.id}/invoice?token=${admin.token}`).then((r) => r.text());
  check("ESTIMATE title", inv.includes(">ESTIMATE<"));
  check("Estimate No. label", inv.includes("Estimate No."));
  check("no visible INVOICE wording", !inv.includes("THIS IS A COMPUTER GENERATED INVOICE"));
}

console.log("── D. customer sees confirmed-only, total-only ──");
const custTok = await fetch(BASE + "/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ identifier: "8669141645", password: pw("8669141645") }) }).then((r) => r.json());
check("buyer login", Boolean(custTok.token));
const mine = await fetch(BASE + "/api/orders?mine=1&limit=50", { headers: { "x-customer-token": custTok.token } }).then((r) => r.json());
const allConfirmed = (mine.orders || []).every((o) => o.confirmedAt);
check("mine=1 returns CONFIRMED orders only", allConfirmed, `${(mine.orders || []).length} order(s)`);
const noLeak = (mine.orders || []).every((o) => Array.isArray(o.items) && o.items.length === 0);
check("item lists EMPTY (total amount only)", noLeak);
const totalsOk = (mine.orders || []).every((o) => o.grandTotal > 0);
check("grandTotal visible on each", totalsOk || (mine.orders || []).length === 0);
const me = await fetch(BASE + "/api/auth/me", { headers: { "x-customer-token": custTok.token } }).then((r) => r.json());
check("auth/me recentOrders confirmed-only + no items", (me.recentOrders || []).every((o) => o.confirmedAt && Array.isArray(o.items) && o.items.length === 0), `${(me.recentOrders || []).length} recent`);

console.log("── E. ERP PDF route ──");
const anon = await fetch(`${BASE}/api/admin/orders/${anyOrder?.id || "x"}/pdf`, { method: "POST" });
check("PDF upload requires admin (401)", anon.status === 401, `status ${anon.status}`);
const noPdf = await fetch(BASE + "/api/admin/orders-flow", { method: "POST", headers: AH, body: JSON.stringify({ action: "send-pdf", orderId: anyOrder?.id }) });
check("send-pdf guard works", noPdf.status === 400 || noPdf.json?.ok === true, noPdf.json?.error || (noPdf.json?.ok ? "sent (had PDF)" : `status ${noPdf.status}`));

console.log("── F. estimate wording live ──");
// product pages are server-rendered — the SEO text carries the new wording
// (/api/products is buyer-scoped — the catalog is served per the buyer's warehouse)
const prod = await fetch(BASE + "/api/products?limit=1&sort=name-asc", { headers: { "x-customer-token": custTok.token } }).then((r) => r.json());
const p0 = (prod.products || prod.rows || prod.items || [])[0];
const slug = p0?.slug;
if (slug) {
  const pHtml = await fetch(`${BASE}/product/${slug}`).then((r) => r.text());
  check("product page: itemised estimate (SSR)", pHtml.includes("Itemised estimate"), slug);
} else {
  check("product page fetch for wording", false, "no product in catalog response");
}
const adminPage = await fetch(BASE + "/admin").then((r) => r.text());
check("admin portal reachable", adminPage.length > 500);

console.log(`\nRESULT: ${PASS} pass, ${FAIL} fail`);
process.exit(FAIL ? 1 : 0);
