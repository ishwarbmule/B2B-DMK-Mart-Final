/**
 * B2B Customer Management (ERP) — admin API for the separate ERP-customer
 * section in the portal. The ERP database stays STRICTLY READ-ONLY; every
 * write lands on the local `Customer` rows (source="ERP") only.
 *
 * GET  ?view=status    mapping presence + local ERP-customer counts + ERP reachability
 * GET  ?view=types     distinct ERP customerType values (admin ticks the B2B ones)
 * GET  ?view=preview   first rows of the mapped ERP table (sanity check before sync)
 * GET  ?view=list      LOCAL imported customers (source=ERP) with profile completion
 * POST {action:"detect"}        auto-detect table + columns → suggested mapping
 * POST {action:"save-mapping"}  persist the mapping (auto or admin-corrected)
 * POST {action:"sync"}          { types: [...], importStatus } → pull B2B customers
 * POST {action:"set-status"}    { id, status } approve / suspend an imported customer
 */
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireAdmin, jsonError } from "@/lib/admin-auth";
import { testErpConnection } from "@/lib/erp-mysql";
import {
  getCustomerMapping, saveCustomerMapping, autoDetectCustomerMapping,
  listCustomerTypeValues, previewErpCustomers, syncErpCustomers, erpCustomerCounts,
  type CustomerMapping,
} from "@/lib/erp-customer-sync";
import { missingProfileFields, profilePercent } from "@/lib/profile";
import { parseStorePhotos } from "@/lib/cloudinary";
import { ensureStartPassword } from "@/lib/customer-credentials";

export const dynamic = "force-dynamic";

/** Route-level deadline — a stalled Neon query must answer with clean JSON, never
 *  outlive the Hostinger proxy and show the admin a bare 504 (the same lesson the
 *  ERP MySQL connector already learned: withDeadline everywhere an await can hang). */
async function withDeadline<T>(p: Promise<T>, ms = 25_000): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, rej) => {
        timer = setTimeout(
          () => rej(new Error(`Database query timed out after ${Math.round(ms / 1000)}s — try again in a moment`)),
          ms,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function GET(req: NextRequest) {
  const unauthorized = requireAdmin(req);
  if (unauthorized) return unauthorized;
  const url = req.nextUrl.searchParams;
  const view = url.get("view") || "status";

  try {
    if (view === "status") {
      const [mapping, counts, erp] = await withDeadline(
        Promise.all([
          getCustomerMapping(),
          erpCustomerCounts(),
          testErpConnection().catch(() => ({ ok: false, error: "unreachable" })),
        ]),
      );
      return NextResponse.json({ ok: true, mapping, counts, erpOk: Boolean((erp as { ok?: boolean }).ok) });
    }

    if (view === "types") {
      const m = await withDeadline(getCustomerMapping());
      if (!m) return jsonError("No customer mapping yet — run Detect first");
      const values = await withDeadline(listCustomerTypeValues(m));
      return NextResponse.json({ ok: true, table: m.table, typeCol: m.typeCol ?? "", values });
    }

    if (view === "preview") {
      const m = await withDeadline(getCustomerMapping());
      if (!m) return jsonError("No customer mapping yet — run Detect first");
      const page = Math.max(1, parseInt(url.get("page") || "1"));
      const q = url.get("q") || "";
      const { rows, total } = await withDeadline(previewErpCustomers(m, page, q));
      return NextResponse.json({ ok: true, table: m.table, columns: [...new Set([m.idCol, m.nameCol, m.firmCol, m.phoneCol, m.cityCol, m.typeCol].filter(Boolean) as string[])], rows, total, page });
    }

    if (view === "list") {
      const q = (url.get("q") || "").trim();
      const status = url.get("status") || "";
      const page = Math.max(1, parseInt(url.get("page") || "1"));
      const limit = 50;
      const where: Record<string, unknown> = { source: "ERP" };
      if (status) where.status = status;
      if (q) {
        where.OR = [
          { name: { contains: q } },
          { shopName: { contains: q } },
          { phone: { contains: q.replace(/\D/g, "") || q } },
          { city: { contains: q } },
        ];
      }
      const [rows, total] = await withDeadline(
        Promise.all([
          db.customer.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * limit, take: limit }),
          db.customer.count({ where }),
        ]),
      );
      return NextResponse.json({
        ok: true,
        total,
        page,
        rows: rows.map((c) => {
          const missing = missingProfileFields(c);
          return {
            id: c.id, name: c.name, shopName: c.shopName, phone: c.phone, email: c.email,
            gstin: c.gstin, address: c.address, city: c.city, pincode: c.pincode,
            customerType: c.customerType, tier: c.tier, status: c.status,
            source: c.source, erpId: c.erpId, erpType: c.erpType,
            erpSyncedAt: c.erpSyncedAt, storePhotos: parseStorePhotos(c.storePhotos),
            lat: c.lat, lng: c.lng,
            profileComplete: missing.length === 0,
            profilePercent: profilePercent(c),
            missing: missing.map((m2) => m2.label),
          };
        }),
      });
    }

    return jsonError("Unknown view");
  } catch (e) {
    return jsonError(e instanceof Error ? e.message.slice(0, 300) : "B2B customers request failed", 500);
  }
}

export async function POST(req: NextRequest) {
  const unauthorized = requireAdmin(req);
  if (unauthorized) return unauthorized;
  let body: { action?: string; mapping?: CustomerMapping; types?: string[]; importStatus?: string; id?: string; status?: string };
  try {
    body = await req.json();
  } catch {
    return jsonError("Invalid body");
  }
  const action = body.action || "";

  try {
    if (action === "detect") {
      const { mapping } = await autoDetectCustomerMapping();
      if (!mapping) return jsonError("No customer-like table found in the ERP database");
      return NextResponse.json({ ok: true, mapping });
    }

    if (action === "save-mapping") {
      const m = body.mapping;
      if (!m?.table || !m?.idCol || !m?.nameCol) return jsonError("Mapping needs at least table + id + name columns");
      await saveCustomerMapping(m);
      return NextResponse.json({ ok: true });
    }

    if (action === "sync") {
      const result = await syncErpCustomers({
        types: body.types || [],
        importStatus: body.importStatus,
        onProgress: () => { /* streamed result only */ },
      });
      return NextResponse.json({ ok: true, result });
    }

    if (action === "set-status") {
      const id = body.id || "";
      const status = body.status || "";
      if (!id || !["PENDING", "APPROVED", "SUSPENDED"].includes(status)) return jsonError("Invalid status change");
      // scoped lookup — never touch non-ERP customers with the same id path
      const cust = await db.customer.findFirst({
        where: { id, source: "ERP" },
        select: { id: true, phone: true },
      });
      if (!cust) return jsonError("ERP customer not found", 404);
      // LOGIN-ON-APPROVAL POLICY — login ID = mobile, start password = 123456,
      // forced password-change popup on first login (never resets a password
      // the customer already chose).
      const startPasswordAssigned = status === "APPROVED" ? await ensureStartPassword(cust.id) : false;
      await db.customer.update({
        where: { id: cust.id },
        data: { status, approvedAt: status === "APPROVED" ? new Date() : null, approvedBy: status === "APPROVED" ? "ADMIN" : "" },
      });
      return NextResponse.json({ ok: true, loginId: cust.phone, startPasswordAssigned, startPassword: startPasswordAssigned ? "123456" : undefined });
    }

    return jsonError("Unknown action");
  } catch (e) {
    return jsonError(e instanceof Error ? e.message.slice(0, 300) : "B2B customers action failed", 500);
  }
}
