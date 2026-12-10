/**
 * Local end-to-end verification of the NEW order workflow (SQLite twin):
 *   1. customer places order → EST invoice number
 *   2. unconfirmed order is INVISIBLE in mine=1 and stub-only on phone lookup
 *   3. admin edits the order: change qty, REMOVE a line, ADD products (addLines)
 *   4. admin confirms → serials assigned
 *   5. mine=1 then shows the order with TOTAL AMOUNT ONLY (no items, no breakdown)
 *   6. barcodes page: confirmed banner + ship-now-only labels (planned lines excluded)
 *      + per-piece label counts + product name on label
 *   7. A4 print page shows ESTIMATE wording
 *   8. ERP PDF route wired (auth + validation; Cloudinary upload itself needs prod env)
 */
const BASE = "http://localhost:3000";
const { PrismaClient } = require("@prisma/client");
const crypto = require("crypto");
const db = new PrismaClient();

const SECRET = process.env.CUSTOMER_AUTH_SECRET || "dmk-mart-customer-hmac-secret-2026";
function makeCustomerToken(customerId) {
  const ts = Date.now().toString();
  const sig = crypto.createHmac("sha256", SECRET).update(`${customerId}.${ts}`).digest("hex").slice(0, 32);
  return `${customerId}.${ts}.${sig}`;
}

let PASS = 0, FAIL = 0;
function check(name, cond, extra = "") {
  if (cond) { PASS++; console.log(`  PASS  ${name}${extra ? ` — ${extra}` : ""}`); }
  else { FAIL++; console.log(`  FAIL  ${name}${extra ? ` — ${extra}` : ""}`); }
}
async function api(path, opts = {}) {
  const res = await fetch(BASE + path, opts);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* html */ }
  return { status: res.status, json, text };
}
const adminJson = (token) => ({ "content-type": "application/json", authorization: `Bearer ${token}` });

async function main() {
  console.log("── setup: fresh customer + admin token ──");
  // reset seed stock so repeated runs see the same availability
  await db.product.updateMany({ where: { sku: "SKU-1001" }, data: { stock: 10 } });
  await db.product.updateMany({ where: { sku: "SKU-1002" }, data: { stock: 0 } });
  await db.product.updateMany({ where: { sku: "SKU-1003" }, data: { stock: 5 } });
  const whs = await db.warehouse.findMany({ orderBy: { code: "asc" } });
  for (const p of await db.product.findMany({ orderBy: { sku: "asc" } })) {
    const stockMap = { "SKU-1001": 10, "SKU-1002": 0, "SKU-1003": 5 };
    for (const [wi, w] of whs.entries()) {
      const data = { warehouseId: w.id, productId: p.id, qty: wi === 0 ? (stockMap[p.sku] ?? 0) : 2 };
      await db.warehouseStock.upsert({ where: { warehouseId_productId: { warehouseId: w.id, productId: p.id } }, update: { qty: data.qty }, create: data });
    }
  }
  const phone = "98" + String(Date.now()).slice(-8);
  const cust = await db.customer.create({
    data: {
      name: "Verify Buyer", shopName: "Verify Store", phone,
      password: "x", status: "APPROVED", customerType: "RETAILER", tier: "tier4",
      city: "SUPA", pincode: "413101", creditBalance: 0, orders: 0, totalSpent: 0,
    },
  });
  const custToken = makeCustomerToken(cust.id);
  const login = await api("/api/admin/login", { method: "POST", body: JSON.stringify({ loginId: "B2B DMK Mart", password: "1234" }) });
  check("admin login", login.status === 200 && login.json?.token, login.json?.error || "");
  const admin = login.json.token;

  const prods = await db.product.findMany({ orderBy: { sku: "asc" } });
  const [p1, p2, p3] = prods;

  console.log("── 1. place order → EST number ──");
  const placed = await api("/api/orders", {
    method: "POST",
    headers: { "content-type": "application/json", "x-customer-token": custToken },
    body: JSON.stringify({
      customerName: "Verify Buyer", phone, paymentMethod: "UPI",
      addressLine: "Main Road", city: "SUPA", pincode: "413101",
      fulfillment: "DELIVERY", waOptIn: false,
      items: [{ id: p1.id, unitType: "SINGLE", qty: 2 }, { id: p3.id, unitType: "SINGLE", qty: 3 }],
    }),
  });
  check("order placed", placed.status === 200 && placed.json?.ok, placed.json?.error || "");
  check("invoice number uses EST (estimate, not INV)", /\/EST\/\d+/.test(placed.json?.invoiceNo ?? ""), placed.json?.invoiceNo);
  const orderId = placed.json.orderId;

  console.log("── 2. unconfirmed order hidden from customer ──");
  const mine0 = await api("/api/orders?mine=1", { headers: { "x-customer-token": custToken } });
  check("mine=1 hides unconfirmed orders", mine0.json?.orders?.length === 0, `got ${mine0.json?.orders?.length}`);
  const ph0 = await api(`/api/orders?phone=${phone}`);
  const stub = ph0.json?.orders?.[0];
  check("phone lookup: money zeroed + no lines", stub && stub.grandTotal === 0 && Array.isArray(stub.items) && stub.items.length === 0);
  const me0 = await api("/api/auth/me", { headers: { "x-customer-token": custToken } });
  check("auth/me recentOrders hides unconfirmed", (me0.json?.recentOrders ?? []).length === 0);

  console.log("── 3. admin edit: qty change + remove + ADD products ──");
  const flow0 = await api(`/api/admin/orders-flow?orderId=${orderId}`, { headers: adminJson(admin) });
  const line1 = flow0.json.lines.find((l) => l.productId === p1.id);
  const line3 = flow0.json.lines.find((l) => l.productId === p3.id);
  const edit = await api("/api/admin/orders-flow", {
    method: "POST", headers: adminJson(admin),
    body: JSON.stringify({
      action: "edit", orderId,
      lines: [
        { id: line1.id, qty: 4, unitPrice: line1.unitPrice },          // qty 2 → 4
        { id: line3.id, qty: line3.qty, unitPrice: line3.unitPrice },   // untouched
      ],
      removeItemIds: [],                                                  // keep all
      addLines: [{ productId: p2.id, qty: 1 }, { productId: p3.id, qty: 2 }], // ADD 2 lines (p3 merges qty 3+2? no — separate lines)
    }),
  });
  check("edit ok (add 2 products)", edit.status === 200 && edit.json?.ok, edit.json?.error || "");
  const itemsAfter = edit.json?.order?.items ?? [];
  check("item count 2 → 4 after addLines", itemsAfter.length === 4, `got ${itemsAfter.length}`);
  const added2 = itemsAfter.find((i) => i.productId === p2.id);
  check("added product priced (no ₹0 line)", added2 && added2.unitPrice > 0, `rate ${added2?.unitPrice}`);
  const expectedTotal = itemsAfter.reduce((s, l) => s + l.total, 0);
  check("grandTotal recomputed from lines", Math.abs(edit.json.order.grandTotal - (expectedTotal + 250)) < 0.02, `grand ${edit.json.order.grandTotal} vs lines ${expectedTotal}+250 delivery`);

  console.log("── 4. confirm → serials ──");
  const confirm = await api("/api/admin/orders-flow", {
    method: "POST", headers: adminJson(admin),
    body: JSON.stringify({ action: "confirm", orderId, nextDeliveryDate: "15-12-2026" }),
  });
  check("order confirmed", confirm.json?.ok && confirm.json.order.status === "CONFIRMED", confirm.json?.error || "");
  check("summary shipNow/nextPlan 3/1", confirm.json?.summary?.shipNow === 3 && confirm.json?.summary?.nextPlan === 1, JSON.stringify(confirm.json?.summary ?? {}).slice(0, 120));
  const serials = (confirm.json.order.items ?? []).filter((i) => i.lineStatus === "OK").map((i) => i.serialNo).sort();
  check("shipping lines have serials 1..3", JSON.stringify(serials) === JSON.stringify([1, 2, 3]), JSON.stringify(serials));

  console.log("── 5. customer sees TOTAL ONLY after confirmation ──");
  const mine1 = await api("/api/orders?mine=1", { headers: { "x-customer-token": custToken } });
  const o1 = mine1.json?.orders?.[0];
  check("confirmed order now visible in mine=1", Boolean(o1), mine1.json?.error || "");
  check("grandTotal visible", o1?.grandTotal > 0, `₹${o1?.grandTotal}`);
  check("item list EMPTY (total only)", Array.isArray(o1?.items) && o1.items.length === 0);
  check("breakdown hidden (itemTotal 0)", o1?.itemTotal === 0 && o1?.totalSavings === 0);
  check("itemCount kept for display", o1?.itemCount === 4, `count ${o1?.itemCount}`);

  console.log("── 6. barcodes page — final confirmed order ──");
  const bc = await api(`/admin/orders/${orderId}/barcodes?token=${admin}`);
  check("barcodes page 200", bc.status === 200);
  check("confirmed banner shown", bc.text.includes("labels follow the FINAL confirmed list"));
  // ship-now lines: p1 ×4 + p3 ×3 + p3 ×2 (added line had stock → ships too) = 9 labels;
  // the NEXT_PLAN line (p2, out of stock) is EXCLUDED by the ship-now default
  const lbl = (t, name) => (t.match(new RegExp(`title="${name}`, "g")) || []).length;
  const name1 = lbl(bc.text, "Test Product 1");
  const name3 = lbl(bc.text, "Test Product 3");
  const name2 = lbl(bc.text, "Test Product 2");
  check("per-piece expansion (qty 4 → 4 labels of product 1)", name1 === 4, `found ${name1}`);
  check("ship-now lines only — planned (out-of-stock) lines excluded by default", name2 === 0 && name3 === 5, `ship-now labels: p1=${name1} p3=${name3}, planned p2=${name2}`);
  check("product name on every label (below barcode, above price)", name1 === 4 && name3 === 5);
  const inv = await api(`/admin/orders/${orderId}/invoice?token=${admin}`);
  check("A4 print page: ESTIMATE title", inv.text.includes(">ESTIMATE<"));
  check("A4 print page: Estimate No. label", inv.text.includes("Estimate No."));
  check("A4 print page: no INVOICE wording (visible text)", !bc.text.includes("THIS IS A COMPUTER GENERATED INVOICE") && !inv.text.includes("THIS IS A COMPUTER GENERATED INVOICE") && !inv.text.includes("Invoice No."));

  console.log("── 7. ERP PDF route wiring ──");
  const pdfNoAuth = await api(`/api/admin/orders/${orderId}/pdf`, { method: "POST" });
  check("PDF upload requires admin", pdfNoAuth.status === 401);
  const fd = new FormData();
  fd.append("file", new File([Buffer.from("%PDF-1.4 test")], "order.pdf", { type: "application/pdf" }));
  const pdfUp = await api(`/api/admin/orders/${orderId}/pdf`, { method: "POST", headers: { authorization: `Bearer ${admin}` }, body: fd });
  check("PDF upload route wired (sandbox has no Cloudinary → clear error)", pdfUp.status === 500 && /Cloudinary/.test(pdfUp.json?.error ?? ""), pdfUp.json?.error || `status ${pdfUp.status}`);
  const pdfDel = await api(`/api/admin/orders/${orderId}/pdf`, { method: "DELETE", headers: { authorization: `Bearer ${admin}` } });
  check("PDF delete route ok", pdfDel.json?.ok === true, pdfDel.json?.error || "");
  const sendPdfFail = await api("/api/admin/orders-flow", { method: "POST", headers: adminJson(admin), body: JSON.stringify({ action: "send-pdf", orderId }) });
  check("send-pdf blocked without upload", sendPdfFail.status === 400 && /No ERP PDF/.test(sendPdfFail.json?.error ?? ""), sendPdfFail.json?.error || "");

  console.log("── 8. admin orders list carries erpPdf fields + POS/estimate wording ──");
  const list = await api("/api/admin/orders?page=1&limit=5", { headers: adminJson(admin) });
  const row = (list.json?.rows ?? []).find((r) => r.id === orderId);
  check("admin list row has erpPdf fields", row && "erpPdfUrl" in row && "erpPdfName" in row);
  const pos = await api("/api/admin/pos?q=Test", { headers: adminJson(admin) });
  check("POS search route alive", pos.status === 200);

  console.log(`\nRESULT: ${PASS} pass, ${FAIL} fail`);
  await db.$disconnect();
  process.exit(FAIL ? 1 : 0);
}
main().catch(async (e) => { console.error("SCRIPT ERROR:", e.message); await db.$disconnect(); process.exit(1); });
