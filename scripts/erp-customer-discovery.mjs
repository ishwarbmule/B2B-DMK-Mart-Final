/**
 * ERP B2B customer discovery — READ-ONLY probe.
 * Credentials parsed from scripts/save-erp-creds.js — never printed.
 * Prints only table names, column names and row counts (no personal data dumps).
 */
import { readFileSync } from "node:fs";
import mysql from "mysql2/promise";

const src = readFileSync("/home/z/my-project/scripts/save-erp-creds.js", "utf8");
const pairs = [...src.matchAll(/key:\s*"(erp_db_\w+)",\s*value:\s*"([^"]*)"/g)];
const cfg = Object.fromEntries(pairs.map((m) => [m[1], m[2]]));
if (!cfg.erp_db_host) { console.error("NO CREDS FOUND"); process.exit(1); }

const conn = await mysql.createConnection({
  host: cfg.erp_db_host,
  port: Number(cfg.erp_db_port || 3306),
  user: cfg.erp_db_user,
  password: cfg.erp_db_password,
  database: cfg.erp_db_name,
  multipleStatements: false,
  connectTimeout: 20000,
});

async function q(sql, params = []) {
  const [rows] = await conn.query(sql, params);
  return rows;
}

try {
  // 1. All tables (name + approx rows)
  const tables = await q(
    `SELECT table_name, table_rows FROM information_schema.tables WHERE table_schema = ? ORDER BY table_name`,
    [cfg.erp_db_name]
  );
  console.log("=== ALL TABLES ===");
  for (const t of tables) console.log(`  ${t.table_name}  (~${t.table_rows})`);

  // 2. Tables whose name smells like customers
  const pat = /(customer|party|partie|account|acct|client|buyer|ledger|cust)/i;
  const cand = tables.filter((t) => pat.test(t.table_name));
  console.log("\n=== CUSTOMER-LIKE CANDIDATES ===");
  for (const t of cand) {
    console.log(`\n-- ${t.table_name} (~${t.table_rows})`);
    const cols = await q(`SHOW COLUMNS FROM \`${t.table_name}\``);
    console.log("   cols: " + cols.map((c) => `${c.Field}:${c.Type}`).join(", "));
  }

  // 3. Columns across ALL tables that reference B2B-ish or customer-ish fields
  console.log("\n=== B2B / CUSTOMER COLUMNS ANYWHERE ===");
  const colRows = await q(
    `SELECT table_name, column_name, column_type FROM information_schema.columns
     WHERE table_schema = ? AND (
       column_name REGEXP 'b2b|B2B|business_type|cust_type|customer_type|party_type|acct_type|type_of|retail|wholesale|gst|gstin|gst_no'
     ) ORDER BY table_name`,
    [cfg.erp_db_name]
  );
  for (const r of colRows) console.log(`  ${r.table_name}.${r.column_name} ${r.column_type}`);
} catch (e) {
  console.error("PROBE ERROR:", e instanceof Error ? e.message.slice(0, 300) : e);
} finally {
  await conn.end();
}
