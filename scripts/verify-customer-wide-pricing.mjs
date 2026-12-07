#!/usr/bin/env node
/* Production verify — customer-wide price authority (all brands & products).
 * Expected swap values come from the REAL shared helper (pricing.ts transpiled). */
import { createRequire } from "module";
const require = createRequire(import.meta.url);
const pricing = require("/tmp/pricelib/pricing.js");

const BASE = "https://b2b-dmk-mart.vercel.app";
const jf = async (path, opts = {}, headers = {}) => {
  const res = await fetch(BASE + path, {
    method: opts.method || "GET",
    headers: { "content-type": "application/json", ...(opts.body ? {} : {}), ...headers },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let d = null;
  try { d = await res.json(); } catch { d = { raw: "non-json" }; }
  return { status: res.status, d };
};

const rows = (await import("/home/z/my-project/scripts/customer-master-rows.json", { with: { type: "json" } })).default;
const pw = (phone) => rows.find((r) => r["Mobile Phone"] === phone)["Store Plain Password"];

let fails = [];
const check = (name, ok, detail = "") => {
  console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : `  [${detail}]`));
  if (!ok) fails.push(name);
};

// A) admin login + schema-sync
let { status, d } = await jf("/api/admin/login", { method: "POST", body: { loginId: "B2B DMK Mart", password: "1234" } });
const tok = d.token;
check("A1 admin login", status === 200 && !!tok, JSON.stringify(d).slice(0, 120));
const AH = { authorization: `Bearer ${tok}` };
({ status, d } = await jf("/api/admin/schema-sync", { method: "POST" }, AH));
const touched = [...(d.applied || []), ...(d.alreadyPresent || [])];
check("A2 schema-sync ran", status === 200 && touched.some((x) => x.includes("pickupSource") || x.includes("deliverySource")), JSON.stringify(d).slice(0, 200));
({ status, d } = await jf("/api/admin/schema-sync", {}, AH));
const cols = Object.fromEntries((d.columns || []).map((c) => [c.column, c.exists]));
check("A3 pickupSource+deliverySource exist in DB", cols.pickupSource && cols.deliverySource, JSON.stringify(cols));

// find customer ids
({ status, d } = await jf("/api/admin/crud/customers", {}, AH));
const crows = d.rows || [];
const cidA = crows.find((r) => r.phone === "8669141645")?.id;
const cidB = crows.find((r) => r.phone === "9370832476")?.id;
check("A4 test+control customers found", !!cidA && !!cidB, `A=${cidA} B=${cidB}`);

// B) set the wide rule on A: pickup=tier2, delivery=pickup
({ status, d } = await jf("/api/admin/crud/customers", { method: "PATCH", body: { id: cidA, pickupSource: "tier2", deliverySource: "pickup" } }, AH));
check("B1 wide rule saved", status === 200 && d.row?.pickupSource === "tier2" && d.row?.deliverySource === "pickup", JSON.stringify(d).slice(0, 150));

// customer logins
const login = async (phone) => {
  const { status, d } = await jf("/api/auth/login", { method: "POST", body: { identifier: phone, password: pw(phone) } });
  if (status !== 200 || !d.token) throw new Error(`login ${phone}: ${status} ${JSON.stringify(d).slice(0, 120)}`);
  return d.token;
};
const tokA = await login("8669141645");
const tokB = await login("9370832476");
const CH = { "x-customer-token": tokA };

// C) customer A payload honors the rule across brands
({ status, d } = await jf("/api/products?page=1&limit=60&sort=name-asc", {}, CH));
const prods = d.products || [];
const brandsHit = [...new Set(prods.map((p) => p.brand?.name || "?"))].sort();
const bad = [];
for (const p of prods) {
  const swap = pricing.customerRuleSwap(p, "tier4", "tier2", "pickup");
  const wantPickup = swap.tierColumn ?? p.tier4; // tier4 column untouched when tier2=0
  const wantDelivery = swap.deliveryRate ?? p.deliveryRate;
  if (wantPickup != null && p.tier4 !== wantPickup) bad.push(`${p.name.slice(0, 18)} pickup ${p.tier4}!=${wantPickup}`);
  if (wantDelivery != null && p.deliveryRate !== wantDelivery) bad.push(`${p.name.slice(0, 18)} delivery ${p.deliveryRate}!=${wantDelivery}`);
}
check(`C1 rule honored across ${brandsHit.length} brands (${prods.length} products)`, prods.length > 20 && bad.length === 0, bad.slice(0, 3).join(" · "));
console.log(`     brands covered: ${brandsHit.slice(0, 8).join(", ")}${brandsHit.length > 8 ? " …" : ""}`);

// D) control buyer B — different prices than rule-bound A on shared products
({ status, d } = await jf("/api/products?page=1&limit=40&sort=name-asc", {}, { "x-customer-token": tokB }));
const prodsB = d.products || [];
const mapA = Object.fromEntries(prods.map((p) => [p.id, p]));
let shared = 0, diff = 0;
for (const p of prodsB) {
  const a = mapA[p.id];
  if (!a) continue;
  shared++;
  if (p.tier4 !== a.tier4 || p.deliveryRate !== a.deliveryRate) diff++;
}
check("D1 control buyer unaffected by A's rule", shared > 10 && diff === shared, `shared=${shared} differing=${diff}`);

// E) pin beats the wide rule
({ status, d } = await jf("/api/admin/products?limit=3&status=active", {}, AH));
const prod0 = (d.rows || [])[0];
if (!prod0?.id) throw new Error(`admin products fetch failed: ${status} ${JSON.stringify(d).slice(0, 200)}`);
({ status, d } = await jf(`/api/admin/customers/${cidA}/product-prices`, { method: "PUT", body: { productId: prod0.id, pickupPrice: 777, deliveryPrice: null } }, AH));
check("E1 pin saved", status === 200 || status === 201, JSON.stringify(d).slice(0, 120));
({ status, d } = await jf(`/api/products?id=${prod0.id}`, {}, CH));
const hit0 = (d.products || [{}])[0];
check("E2 pin (777) beats wide rule", hit0.tier4 === 777, `tier4=${hit0.tier4}`);

// F) single-product fetch personalized (pinless product)
const pinless = prods.find((p) => p.id !== prod0.id);
if (pinless) {
  ({ status, d } = await jf(`/api/products?id=${pinless.id}`, {}, CH));
  const hit = (d.products || [{}])[0];
  const want = mapA[pinless.id];
  check("F1 /api/products?id= personalized", status === 200 && hit.tier4 === want.tier4 && hit.deliveryRate === want.deliveryRate, `${hit.tier4}/${hit.deliveryRate} vs ${want.tier4}/${want.deliveryRate}`);
}

// H) HIDDEN RATE MODES — "no pickup pricing showing" / "no delivery pricing showing"
({ status, d } = await jf("/api/admin/crud/customers", { method: "PATCH", body: { id: cidA, pickupSource: "hidden", deliverySource: "hidden" } }, AH));
check("H1 both rates hidden saved", status === 200 && d.row?.pickupSource === "hidden" && d.row?.deliverySource === "hidden", JSON.stringify(d).slice(0, 150));

({ status, d } = await jf("/api/products?page=1&limit=24", {}, CH));
const prodsH = d.products || [];
check("H2 payload flags pickupHidden+deliveryHidden on every row", prodsH.length > 5 && prodsH.every((p) => p.pickupHidden === true && p.deliveryHidden === true), `rows=${prodsH.length} flagged=${prodsH.filter((p) => p.pickupHidden && p.deliveryHidden).length}`);

// /me exposes the booleans that gate the cart + checkout fulfillment toggles
({ status, d } = await jf("/api/auth/me", {}, CH));
check("H3 /me pickupHidden+deliveryHidden true", status === 200 && d.customer?.pickupHidden === true && d.customer?.deliveryHidden === true, JSON.stringify(d.customer || d).slice(0, 150));

// orders in a hidden mode are refused server-side (no order is created)
({ status, d } = await jf("/api/admin/crud/warehouses", {}, AH));
const whId = (d.rows || []).find((w) => w.active !== false)?.id || (d.rows || [])[0]?.id;
({ status, d } = await jf("/api/orders", { method: "POST", body: { customerName: "Karan", phone: "8669141645", paymentMethod: "UPI", fulfillment: "PICKUP", pickupWarehouseId: whId || "", items: [{ id: prodsH[0]?.id, unitType: "SINGLE", qty: 1 }] } }, CH));
check("H4 PICKUP order refused while hidden", status === 400 && /not available/i.test(d.error || ""), `${status} ${JSON.stringify(d).slice(0, 150)}`);
({ status, d } = await jf("/api/orders", { method: "POST", body: { customerName: "Karan", phone: "8669141645", paymentMethod: "UPI", fulfillment: "DELIVERY", addressLine: "Test Street 12", city: "Pune", pincode: "411001", items: [{ id: prodsH[0]?.id, unitType: "SINGLE", qty: 1 }] } }, CH));
check("H5 DELIVERY order refused while hidden", status === 400 && /not available/i.test(d.error || ""), `${status} ${JSON.stringify(d).slice(0, 150)}`);

// single-product fetch (the detail buy box's personalized payload) carries the flags too
({ status, d } = await jf(`/api/products?id=${prodsH[0]?.id}`, {}, CH));
const hitH = (d.products || [])[0];
check("H6 single fetch flags", status === 200 && hitH?.pickupHidden === true && hitH?.deliveryHidden === true, JSON.stringify(hitH || d).slice(0, 120));

// control buyer B still sees BOTH rates — no hidden flags anywhere
({ status, d } = await jf("/api/products?page=1&limit=10", {}, { "x-customer-token": tokB }));
const prodsB2 = d.products || [];
check("H7 control buyer has no hidden flags", prodsB2.length > 0 && prodsB2.every((p) => !p.pickupHidden && !p.deliveryHidden), `rows=${prodsB2.length} flagged=${prodsB2.filter((p) => p.pickupHidden || p.deliveryHidden).length}`);

// G) cleanup — remove pin, reset rule
await jf(`/api/admin/customers/${cidA}/product-prices?productId=${prod0.id}`, { method: "DELETE" }, AH);
({ status, d } = await jf("/api/admin/crud/customers", { method: "PATCH", body: { id: cidA, pickupSource: "", deliverySource: "" } }, AH));
check("G1 cleanup (pin removed, rule reset)", status === 200 && d.row?.pickupSource === "", JSON.stringify(d).slice(0, 100));
({ status, d } = await jf("/api/products?page=1&limit=10", {}, CH));
check("G2 reset clears hidden flags", status === 200 && (d.products || []).every((p) => !p.pickupHidden && !p.deliveryHidden), `${status} flagged=${(d.products || []).filter((p) => p.pickupHidden || p.deliveryHidden).length}`);

console.log("\n" + (fails.length ? `FAILURES: ${fails.join(", ")}` : "ALL PASS"));
process.exit(fails.length ? 1 : 0);
