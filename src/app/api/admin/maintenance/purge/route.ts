import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/maintenance/purge
 *
 * One-shot launch-day reset (2026-12-14): wipes ALL test/seed transactional
 * data so the store can start fresh adding real customers.
 *
 * CLEARED : orders (+items), return requests, customers (+per-product price
 *           overrides), OTP codes, activity logs, purchases, stock transfers.
 * KEPT    : full catalog & pricing (products, categories, brands, slabs),
 *           ERP data (warehouses, stock, mirrors, sync events, price-change
 *           log), offers, coupons, brand ads, sliders, site pages/SEO,
 *           settings, admin/staff accounts.
 *
 * Guards: valid admin token (Authorization/x-admin-token) AND body
 * { confirm: "PURGE-TEST-DATA" }. Every call snapshots what it deletes and
 * returns the snapshot inline so a backup copy can be stored outside the DB.
 */
export async function POST(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;

  let confirm = "";
  try {
    const body = await req.json();
    confirm = String(body?.confirm || "");
  } catch {
    /* empty body */
  }
  if (confirm !== "PURGE-TEST-DATA") {
    return NextResponse.json(
      { error: "Confirmation required", hint: 'POST { "confirm": "PURGE-TEST-DATA" }' },
      { status: 400 },
    );
  }

  // ---- 1. SNAPSHOT (returned to the caller as an off-DB backup) ----
  const [orders, customers, purchases, returns, stockTransfers, activityLogs, otpCodes] =
    await Promise.all([
      db.order.findMany({ include: { items: true }, orderBy: { createdAt: "asc" } }),
      db.customer.findMany({ include: { priceOverrides: true }, orderBy: { createdAt: "asc" } }),
      db.purchase.findMany({ orderBy: { createdAt: "asc" } }),
      db.returnRequest.findMany({ orderBy: { createdAt: "asc" } }),
      db.stockTransfer.findMany({ include: { items: true }, orderBy: { createdAt: "asc" } }),
      db.activityLog.findMany({ orderBy: { createdAt: "asc" }, take: 10000 }),
      db.otpCode.findMany({ orderBy: { createdAt: "asc" }, take: 20000 }),
    ]);

  const backup = {
    exportedAt: new Date().toISOString(),
    note: "Pre-launch data reset backup — B2B DMK Mart production (Neon app DB).",
    orders,
    customers,
    purchases,
    returns,
    stockTransfers,
    activityLogs,
    otpCodes,
  };

  // ---- 2. DELETE (FK-safe order) ----
  const returnsDel = await db.returnRequest.deleteMany({});
  const orderItemsDel = await db.orderItem.deleteMany({});
  const ordersDel = await db.order.deleteMany({});
  const priceOverridesDel = await db.customerProductPrice.deleteMany({});
  const customersDel = await db.customer.deleteMany({});
  const otpCodesDel = await db.otpCode.deleteMany({});
  const activityLogsDel = await db.activityLog.deleteMany({});
  const purchasesDel = await db.purchase.deleteMany({});
  const stockTransferItemsDel = await db.stockTransferItem.deleteMany({});
  const stockTransfersDel = await db.stockTransfer.deleteMany({});

  // ---- 3. KEPT-inventory sanity counts (prove catalog/ERP untouched) ----
  const [
    products, brands, topCategories, midCategories, endCategories, warehouses,
    warehouseStocks, priceSlabs, offers, coupons, ads, sliders, salesPersons,
    settings, priceChangeLogs, syncEvents, erpProductMirrors, adminUsers,
    warehouseManagers, deliveryMen, stores, zones,
  ] = await Promise.all([
    db.product.count(), db.brand.count(), db.topCategory.count(), db.midCategory.count(),
    db.endCategory.count(), db.warehouse.count(), db.warehouseStock.count(),
    db.priceSlab.count(), db.offer.count(), db.coupon.count(), db.ad.count(),
    db.slider.count(), db.salesPerson.count(), db.setting.count(),
    db.priceChangeLog.count(), db.syncEvent.count(), db.erpProductMirror.count(),
    db.adminUser.count(), db.warehouseManager.count(), db.deliveryMan.count(),
    db.store.count(), db.zone.count(),
  ]);

  return NextResponse.json({
    ok: true,
    deletedAt: new Date().toISOString(),
    deleted: {
      orders: ordersDel.count,
      orderItems: orderItemsDel.count,
      customers: customersDel.count,
      customerProductPrices: priceOverridesDel.count,
      returnRequests: returnsDel.count,
      otpCodes: otpCodesDel.count,
      activityLogs: activityLogsDel.count,
      purchases: purchasesDel.count,
      stockTransfers: stockTransfersDel.count,
      stockTransferItems: stockTransferItemsDel.count,
    },
    kept: {
      products, brands, topCategories, midCategories, endCategories, warehouses,
      warehouseStocks, priceSlabs, offers, coupons, ads, sliders, salesPersons,
      settings, priceChangeLogs, syncEvents, erpProductMirrors, adminUsers,
      warehouseManagers, deliveryMen, stores, zones,
    },
    backup,
  });
}
