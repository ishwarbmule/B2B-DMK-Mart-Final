#!/usr/bin/env node
/* Toggle a test customer's customer-wide pricing rule on PRODUCTION.
 * Usage: node scripts/set-customer-rule.mjs <phone> <pickupSource> <deliverySource>
 *   e.g. node scripts/set-customer-rule.mjs 8669141645 hidden ""   (hide pickup only)
 *        node scripts/set-customer-rule.mjs 8669141645 "" ""       (reset to defaults)
 */
const BASE = "https://b2b-dmk-mart.vercel.app";
const jf = async (path, opts = {}, headers = {}) => {
  const res = await fetch(BASE + path, {
    method: opts.method || "GET",
    headers: { "content-type": "application/json", ...headers },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let d = null;
  try { d = await res.json(); } catch { d = { raw: "non-json" }; }
  return { status: res.status, d };
};

const [phone, pickupSource, deliverySource] = process.argv.slice(2);
if (!phone || pickupSource === undefined || deliverySource === undefined) {
  console.error("usage: node scripts/set-customer-rule.mjs <phone> <pickupSource> <deliverySource>");
  process.exit(1);
}

const login = await jf("/api/admin/login", { method: "POST", body: { loginId: "B2B DMK Mart", password: "1234" } });
if (login.status !== 200 || !login.d.token) throw new Error(`admin login failed: ${login.status}`);
const AH = { authorization: `Bearer ${login.d.token}` };

const custs = await jf("/api/admin/crud/customers", {}, AH);
const row = (custs.d.rows || []).find((r) => r.phone === phone);
if (!row) throw new Error(`customer ${phone} not found`);

const saved = await jf("/api/admin/crud/customers", { method: "PATCH", body: { id: row.id, pickupSource, deliverySource } }, AH);
console.log(JSON.stringify({ status: saved.status, id: row.id, shop: row.shopName, pickupSource: saved.d.row?.pickupSource, deliverySource: saved.d.row?.deliverySource }));
if (saved.d.row?.pickupSource !== pickupSource || saved.d.row?.deliverySource !== deliverySource) process.exit(1);
