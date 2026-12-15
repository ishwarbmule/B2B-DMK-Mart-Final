#!/usr/bin/env node
/** FULL CATALOG DIFF: live ERP MySQL ↔ live site DB (via admin API).
 *  Finds every product where the website still shows values that differ from
 *  the ERP. Credentials are parsed from scripts/save-erp-creds.js locally and
 *  NEVER printed. Read-only (SELECT only). */
import fs from "node:fs";
import mysql from "/home/z/my-project/node_modules/mysql2/promise.js";

const BASE = "https://b2b-dmk-mart.vercel.app";
const log = (...a) => console.log(...a);

// ── parse creds (never print) ──
const src = fs.readFileSync("/home/z/my-project/scripts/save-erp-creds.js", "utf8");
function grab(key) {
  const m = src.match(new RegExp(`key: "${key}", value: "([^"]*)"`));
  if (!m) throw new Error(`cred key ${key} not found`);
  return m[1];
}
const conn = {
  host: grab("erp_db_host"),
  port: Number(grab("erp_db_port") || 3306),
  user: grab("erp_db_user"),
  password: grab("erp_db_password"),
  database: grab("erp_db_name"),
};

// ── ERP: pull every product row (same mapped columns the sync reads) ──
const pool = mysql.createPool({ ...conn, connectionLimit: 2, connectTimeout: 20000, multipleStatements: false });
const COLS = ["sku", "name", "company", "tier4Retailer", "tier5Mrp", "deliveryRate", "stockQuantity", "isActive", "firmId"];
const erpRows = [];
{
  const PAGE = 800;
  for (let off = 0; ; off += PAGE) {
    const [rows] = await pool.query(
      `SELECT ${COLS.map((c) => `\`${c}\``).join(", ")} FROM \`Product\` ORDER BY \`sku\`, \`id\` LIMIT ${PAGE} OFFSET ${off}`,
    );
    erpRows.push(...rows);
    if (rows.length < PAGE) break;
    if (off > 100000) break;
  }
}
log(`ERP rows read: ${erpRows.length}`);

// ── site: pull every product via admin API (100/page) ──
const login = await fetch(BASE + "/api/admin/login", {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ loginId: "B2B DMK Mart", password: "1234" }),
}).then((r) => r.json());
const H = { authorization: `Bearer ${login.token || login.accessToken}`, "content-type": "application/json" };
const siteRows = [];
for (let page = 1; ; page++) {
  const d = await fetch(`${BASE}/api/admin/products?limit=100&page=${page}`, { headers: H }).then((r) => r.json());
  siteRows.push(...(d.rows || []));
  if (!d.rows?.length || page >= (d.pages || 1)) break;
}
log(`site rows read: ${siteRows.length}`);

// ── diff ──
// first ERP row per SKU ordered by id (the site keeps ONE row per SKU)
const erpBySkuFirst = new Map();
const erpSkuCounts = new Map();
for (const r of erpRows) {
  erpSkuCounts.set(r.sku, (erpSkuCounts.get(r.sku) || 0) + 1);
  if (!erpBySkuFirst.has(r.sku)) erpBySkuFirst.set(r.sku, r);
}
// but the LAST processed row wins in the sync (offset order) — track last too
const erpBySkuLast = new Map();
for (const r of erpRows) erpBySkuLast.set(r.sku, r);

const numEq = (a, b) => Number(a ?? 0) === Number(b ?? 0);
const mism = [];
let missingInErp = 0;
for (const p of siteRows) {
  const e = erpBySkuFirst.get(p.sku);
  if (!e) { missingInErp++; continue; }
  const diffs = [];
  if (String(p.name).trim() !== String(e.name).trim()) diffs.push(`name db="${p.name}" erp="${e.name}"`);
  if (!numEq(p.dealerPrice, e.tier4Retailer)) diffs.push(`dealer db=${p.dealerPrice} erp=${e.tier4Retailer}`);
  if (!numEq(p.mrp, e.tier5Mrp)) diffs.push(`mrp db=${p.mrp} erp=${e.tier5Mrp}`);
  if (!numEq(p.deliveryRate, e.deliveryRate)) diffs.push(`delivery db=${p.deliveryRate} erp=${e.deliveryRate}`);
  if (!numEq(p.stock, e.stockQuantity)) diffs.push(`stock db=${p.stock} erp=${e.stockQuantity}`);
  if (String(p.company).trim() !== String(e.company).trim()) diffs.push(`company db="${p.company}" erp="${e.company}"`);
  if (diffs.length) mism.push({ sku: p.sku, diffs, nErp: erpSkuCounts.get(p.sku) });
}
log(`\n=== DIFF RESULT ===`);
log(`site SKUs with NO ERP row: ${missingInErp}`);
log(`ERP SKUs duplicated across firms: ${[...erpSkuCounts.values()].filter((c) => c > 1).length}`);
log(`site products MISMATCHING ERP: ${mism.length}`);
for (const m of mism.slice(0, 40)) log(`  ${m.sku} (erp rows:${m.nErp}) → ${m.diffs.join(" | ")}`);
await pool.end();
