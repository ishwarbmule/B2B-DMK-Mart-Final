/**
 * READ-ONLY ERP probe — godown truth for the "two warehouses" fix.
 * Lists every godown (id/code/name/city/active + owning firm tax mode) and
 * per-godown stock-row counts, plus the two WH-MAIN rows the sync comment
 * warns about. Only SELECT/DESCRIBE statements are used.
 * Credentials are parsed from scripts/save-erp-creds.js — never printed.
 */
import { readFileSync } from "fs";
const mysql = (await import("mysql2/promise")).default;

const src = readFileSync("/home/z/my-project/scripts/save-erp-creds.js", "utf8");
const pairs = [...src.matchAll(/key:\s*"(erp_db_\w+)",\s*value:\s*"([^"]*)"/g)];
const cfg = Object.fromEntries(pairs.map((m) => [m[1], m[2]]));

const conn = await mysql.createConnection({
  host: cfg.erp_db_host,
  port: Number(cfg.erp_db_port || 3306),
  user: cfg.erp_db_user,
  password: cfg.erp_db_password,
  database: cfg.erp_db_name,
  connectTimeout: 20000,
  ssl: { rejectUnauthorized: false },
});

const q = async (sql, label) => {
  const [rows] = await conn.query(sql);
  console.log(`\n=== ${label} ===`);
  for (const r of rows) console.log(JSON.stringify(r));
  return rows;
};

try {
  await q(
    "SELECT w.`id`, w.`code`, w.`name`, w.`city`, w.`isActive`, f.`name` AS firm, f.`gstMode`, " +
    "(SELECT COUNT(*) FROM `WarehouseStock` s WHERE s.`warehouseId` = w.`id`) AS stockRows " +
    "FROM `Warehouse` w LEFT JOIN `Firm` f ON f.`id` = w.`firmId` ORDER BY w.`name` ASC, w.`id` ASC",
    "ALL godowns (id · code · name · firm · stockRows)"
  );
  await q(
    "SELECT s.`warehouseId`, w.`name`, w.`code`, COUNT(*) AS rows_, " +
    "SUM(CASE WHEN s.`quantity` > 0 THEN 1 ELSE 0 END) AS withQty " +
    "FROM `WarehouseStock` s LEFT JOIN `Warehouse` w ON w.`id` = s.`warehouseId` " +
    "GROUP BY s.`warehouseId`, w.`name`, w.`code` ORDER BY rows_ DESC",
    "stock rows per godown (total vs quantity>0)"
  );
} finally {
  await conn.end();
}
