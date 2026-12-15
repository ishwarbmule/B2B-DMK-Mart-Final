#!/usr/bin/env node
/** ERP sync diagnosis — read-only queries against the live Neon DB.
 *  Prints NO credentials. Checks: recent SyncEvents, sync settings/cursor,
 *  mapping config (column names only), product freshness. */
process.env.DOTENV_CONFIG_QUIET = "true";
require("dotenv").config();
const { PrismaClient } = require("@prisma/client");
const db = new PrismaClient();

const j = (v) => JSON.stringify(v);

(async () => {
  try {
    // 1. recent sync events
    const events = await db.syncEvent.findMany({ orderBy: { createdAt: "desc" }, take: 25 });
    console.log("=== LAST 25 SYNC EVENTS ===");
    for (const e of events) {
      console.log(
        `${e.createdAt.toISOString()} | ${e.action} | ${e.status} | seen=${e.productsSeen} c=${e.created} u=${e.updated} s=${e.skipped} ${e.durationMs}ms`,
      );
      if (e.message) console.log(`    msg: ${e.message.slice(0, 220)}`);
    }

    // 2. sync settings / cursor state
    const keys = [
      "erp_sync_cursor_products", "erp_sync_last_full_at", "erp_sync_last_tick_at",
      "erp_sync_last_warehouses_at", "erp_sync_last_stock_at",
      "erp_sync_selected_whids", "erp_sync_selected_warehouses",
      "erp_sync_product_groups", "erp_wh_neon_map", "erp_auto_sync_minutes",
      "erp_image_base_url",
    ];
    const settings = await db.setting.findMany({ where: { key: { in: keys } } });
    console.log("\n=== SYNC SETTINGS ===");
    for (const s of settings) {
      let v = s.value;
      if (v && v.length > 300) v = v.slice(0, 300) + `…(len ${s.value.length})`;
      console.log(`${s.key} = ${v}`);
    }
    const missing = keys.filter((k) => !settings.some((s) => s.key === k));
    console.log("MISSING KEYS:", j(missing));

    // 3. product mapping — column names only (no creds anywhere here)
    const pmRaw = await db.setting.findUnique({ where: { key: "erp_map_products" } });
    if (pmRaw) {
      const pm = JSON.parse(pmRaw.value);
      console.log("\n=== PRODUCTS MAPPING ===");
      console.log(j({ table: pm.table, skuCol: pm.skuCol, nameCol: pm.nameCol, companyCol: pm.companyCol, mrpCol: pm.mrpCol, rateCol: pm.rateCol, costCol: pm.costCol, deliveryRateCol: pm.deliveryRateCol, stockCol: pm.stockCol, activeCol: pm.activeCol, tier1Col: pm.tier1Col, tier2Col: pm.tier2Col, tier3Col: pm.tier3Col, tier4Col: pm.tier4Col, tier5Col: pm.tier5Col, topCatCol: pm.topCatCol, midCatCol: pm.midCatCol, endCatCol: pm.endCatCol, cols: (pm.columns || []).length }));
    } else console.log("\nNO erp_map_products");
    const smRaw = await db.setting.findUnique({ where: { key: "erp_map_stock" } });
    if (smRaw) {
      const sm = JSON.parse(smRaw.value);
      console.log("=== STOCK MAPPING ===");
      console.log(j({ table: sm.table, skuCol: sm.skuCol, whCol: sm.warehouseCodeCol, qtyCol: sm.qtyCol, skuJoin: sm.skuJoin || null, whJoin: sm.warehouseJoin || null }));
    } else console.log("NO erp_map_stock");
    const wmRaw = await db.setting.findUnique({ where: { key: "erp_map_warehouses" } });
    if (wmRaw) {
      const wm = JSON.parse(wmRaw.value);
      console.log("=== WAREHOUSES MAPPING ===");
      console.log(j(wm));
    }

    // 4. product freshness
    const prodCount = await db.product.count();
    const erpCount = await db.product.count({ where: { syncSource: "ERP" } });
    const localCount = await db.product.count({ where: { syncSource: "LOCAL" } });
    const activeCount = await db.product.count({ where: { active: true } });
    const lastSynced = await db.product.aggregate({ _max: { lastSyncedAt: true } });
    const mirrorCount = await db.erpProductMirror.count();
    const mirrorLast = await db.erpProductMirror.aggregate({ _max: { lastSyncedAt: true } });
    console.log("\n=== PRODUCT FRESHNESS ===");
    console.log(j({
      prodCount, erpCount, localCount, activeCount, mirrorCount,
      lastProductSync: lastSynced._max.lastSyncedAt, lastMirrorSync: mirrorLast._max.lastSyncedAt,
    }));

    // 5. warehouses
    const whs = await db.warehouse.findMany({ where: { source: "ERP" }, select: { id: true, code: true, name: true, active: true, updatedAt: true } });
    console.log("\n=== ERP WAREHOUSES (Neon) ===");
    for (const w of whs) console.log(`${w.active ? "ON " : "off"} ${w.code} | ${w.name} | ${w.updatedAt.toISOString()}`);
  } catch (e) {
    console.error("QUERY ERROR:", e.message);
    process.exitCode = 1;
  } finally {
    await db.$disconnect();
  }
})();
