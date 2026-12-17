/**
 * POST /api/admin/schema-sync — idempotent DDL for columns the Prisma schema
 * expects but a stale production database may still lack. The sandbox has no
 * DB credentials (they live in Vercel env), so additive migrations run here:
 * deploy → admin calls this once → every `ADD COLUMN IF NOT EXISTS` is safe
 * to repeat. GET returns the column audit without touching anything.
 */
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireAdmin, jsonError } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

const STATEMENTS: Array<{ table: string; sql: string; column: string }> = [
  {
    table: "Customer",
    column: "visibleBrands",
    sql: `ALTER TABLE "Customer" ADD COLUMN IF NOT EXISTS "visibleBrands" TEXT NOT NULL DEFAULT '[]'`,
  },
  {
    table: "Customer",
    column: "pickupSource",
    sql: `ALTER TABLE "Customer" ADD COLUMN IF NOT EXISTS "pickupSource" TEXT NOT NULL DEFAULT ''`,
  },
  {
    table: "Customer",
    column: "deliverySource",
    sql: `ALTER TABLE "Customer" ADD COLUMN IF NOT EXISTS "deliverySource" TEXT NOT NULL DEFAULT ''`,
  },
  {
    table: "Customer",
    column: "storePhotos",
    sql: `ALTER TABLE "Customer" ADD COLUMN IF NOT EXISTS "storePhotos" TEXT NOT NULL DEFAULT '[]'`,
  },
  {
    table: "Warehouse",
    column: "image",
    sql: `ALTER TABLE "Warehouse" ADD COLUMN IF NOT EXISTS "image" TEXT NOT NULL DEFAULT ''`,
  },
  {
    table: "Order",
    column: "editedAt",
    sql: `ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "editedAt" TIMESTAMP(3)`,
  },
  {
    table: "Order",
    column: "editedBy",
    sql: `ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "editedBy" TEXT NOT NULL DEFAULT ''`,
  },
  {
    table: "Order",
    column: "customerNotifiedAt",
    sql: `ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "customerNotifiedAt" TIMESTAMP(3)`,
  },
  {
    table: "Order",
    column: "verifiedAt",
    sql: `ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "verifiedAt" TIMESTAMP(3)`,
  },
  {
    table: "Order",
    column: "verifiedBy",
    sql: `ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "verifiedBy" TEXT NOT NULL DEFAULT ''`,
  },
  {
    table: "Order",
    column: "erpPdfUrl",
    sql: `ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "erpPdfUrl" TEXT NOT NULL DEFAULT ''`,
  },
  {
    table: "Order",
    column: "erpPdfName",
    sql: `ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "erpPdfName" TEXT NOT NULL DEFAULT ''`,
  },
  {
    table: "Order",
    column: "erpPdfAt",
    sql: `ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "erpPdfAt" TIMESTAMP(3)`,
  },
  {
    table: "SalesPerson",
    column: "warehouseId",
    sql: `ALTER TABLE "SalesPerson" ADD COLUMN IF NOT EXISTS "warehouseId" TEXT NOT NULL DEFAULT ''`,
  },
  {
    table: "Warehouse",
    column: "lat",
    sql: `ALTER TABLE "Warehouse" ADD COLUMN IF NOT EXISTS "lat" DOUBLE PRECISION`,
  },
  {
    table: "Warehouse",
    column: "lng",
    sql: `ALTER TABLE "Warehouse" ADD COLUMN IF NOT EXISTS "lng" DOUBLE PRECISION`,
  },
  {
    table: "Warehouse",
    column: "geoSource",
    sql: `ALTER TABLE "Warehouse" ADD COLUMN IF NOT EXISTS "geoSource" TEXT NOT NULL DEFAULT ''`,
  },
  {
    table: "Warehouse",
    column: "nearbyCities",
    sql: `ALTER TABLE "Warehouse" ADD COLUMN IF NOT EXISTS "nearbyCities" TEXT NOT NULL DEFAULT '[]'`,
  },
  {
    table: "Customer",
    column: "erpType",
    sql: `ALTER TABLE "Customer" ADD COLUMN IF NOT EXISTS "erpType" TEXT NOT NULL DEFAULT ''`,
  },
  {
    table: "Customer",
    column: "erpSyncedAt",
    sql: `ALTER TABLE "Customer" ADD COLUMN IF NOT EXISTS "erpSyncedAt" TIMESTAMP(3)`,
  },
];

/** Whole-table DDL — Prisma models the prod DB may still lack. Idempotent
 *  (CREATE TABLE IF NOT EXISTS / CREATE INDEX IF NOT EXISTS); column layout
 *  mirrors prisma/schema.prisma. */
const TABLE_STATEMENTS: Array<{ table: string; sql: string }> = [
  {
    table: "CustomerProductPrice",
    sql: `CREATE TABLE IF NOT EXISTS "CustomerProductPrice" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "customerId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "pickupPrice" DOUBLE PRECISION,
  "deliveryPrice" DOUBLE PRECISION,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
)`,
  },
  {
    table: "CustomerProductPrice_unique",
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS "CustomerProductPrice_customerId_productId_key" ON "CustomerProductPrice"("customerId", "productId")`,
  },
  {
    table: "CustomerProductPrice_customerId_idx",
    sql: `CREATE INDEX IF NOT EXISTS "CustomerProductPrice_customerId_idx" ON "CustomerProductPrice"("customerId")`,
  },
  {
    table: "WaMessage",
    sql: `CREATE TABLE IF NOT EXISTS "WaMessage" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "phone" TEXT NOT NULL DEFAULT '',
  "customerId" TEXT,
  "direction" TEXT NOT NULL DEFAULT 'OUT',
  "body" TEXT NOT NULL,
  "kind" TEXT NOT NULL DEFAULT 'text',
  "template" TEXT NOT NULL DEFAULT '',
  "status" TEXT NOT NULL DEFAULT 'QUEUED',
  "provider" TEXT NOT NULL DEFAULT '',
  "error" TEXT,
  "waMessageId" TEXT NOT NULL DEFAULT '',
  "readAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
)`,
  },
  {
    table: "WaMessage_phone_idx",
    sql: `CREATE INDEX IF NOT EXISTS "WaMessage_phone_idx" ON "WaMessage"("phone")`,
  },
  {
    table: "WaMessage_customerId_idx",
    sql: `CREATE INDEX IF NOT EXISTS "WaMessage_customerId_idx" ON "WaMessage"("customerId")`,
  },
  {
    table: "WaMessage_createdAt_idx",
    sql: `CREATE INDEX IF NOT EXISTS "WaMessage_createdAt_idx" ON "WaMessage"("createdAt")`,
  },
];

export async function GET(req: NextRequest) {
  const unauthorized = requireAdmin(req);
  if (unauthorized) return unauthorized;
  const results: Array<{ table: string; column: string; exists: boolean }> = [];
  for (const s of STATEMENTS) {
    const rows = await db.$queryRawUnsafe<Array<{ exists: boolean }>>(
      `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = $1 AND column_name = $2) AS "exists"`,
      s.table, s.column,
    );
    results.push({ table: s.table, column: s.column, exists: Boolean(rows[0]?.exists) });
  }
  const tables: Array<{ table: string; exists: boolean }> = [];
  for (const t of TABLE_STATEMENTS) {
    const rows = await db.$queryRawUnsafe<Array<{ exists: boolean }>>(
      `SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = $1) AS "exists"`,
      t.table.replace(/_(unique|idx)$/, ""),
    );
    tables.push({ table: t.table, exists: Boolean(rows[0]?.exists) });
  }
  return NextResponse.json({ ok: true, columns: results, tables });
}

export async function POST(req: NextRequest) {
  const unauthorized = requireAdmin(req);
  if (unauthorized) return unauthorized;
  const applied: string[] = [];
  const already: string[] = [];
  try {
    for (const s of STATEMENTS) {
      const rows = await db.$queryRawUnsafe<Array<{ exists: boolean }>>(
        `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = $1 AND column_name = $2) AS "exists"`,
        s.table, s.column,
      );
      if (rows[0]?.exists) {
        already.push(`${s.table}.${s.column}`);
        continue;
      }
      await db.$executeRawUnsafe(s.sql);
      applied.push(`${s.table}.${s.column}`);
    }
    for (const t of TABLE_STATEMENTS) {
      try {
        await db.$executeRawUnsafe(t.sql);
        applied.push(t.table);
      } catch {
        already.push(t.table); // e.g. index with a different storage state — non-fatal
      }
    }
    return NextResponse.json({ ok: true, applied, alreadyPresent: already });
  } catch (e) {
    return jsonError(e instanceof Error ? e.message.slice(0, 300) : "Schema sync failed", 500);
  }
}
