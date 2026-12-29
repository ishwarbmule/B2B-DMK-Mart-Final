/**
 * /api/admin/trip — Trip Campaigns admin module backend.
 *
 * GET  ?view=overview            → campaigns + callbacks + mapping stats + master status
 * GET  ?view=campaign&id=…       → campaign detail with per-customer logs
 * GET  ?view=callbacks           → callback request board
 * GET  ?view=mapping&q=          → location mappings (filter: all | unmapped) + suggestions
 *
 * POST { action }: seed-master | remap-customers | override-mapping | poll-now |
 *                  run-campaign | retry-campaign | update-callback | toggle-optout
 */

import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireAdmin, jsonError } from "@/lib/admin-auth";
import { autoMapAllCustomers, mapCustomerRow, seedTripMaster } from "@/lib/customer-mapping";
import { pollTripEvents } from "@/lib/trip-poller";
import { processErpTripEvent, retryFailedSends } from "@/lib/trip-notify";
import { suggestBelt } from "@/lib/trip-matching";
import { getWhatsAppStatus } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const unauthorized = requireAdmin(req);
  if (unauthorized) return unauthorized;
  try {
    const sp = req.nextUrl.searchParams;
    const view = sp.get("view") || "overview";

    if (view === "campaign") {
      const id = sp.get("id") || "";
      const campaign = await db.whatsappCampaign.findUnique({ where: { id } });
      if (!campaign) return jsonError("Campaign not found", 404);
      const logs = await db.tripNotificationLog.findMany({
        where: { campaignId: id },
        include: { customer: { select: { id: true, name: true, shopName: true, phone: true, city: true } } },
        orderBy: { createdAt: "asc" },
        take: 500,
      });
      const mlogs = await db.whatsappMessageLog.findMany({ where: { campaignId: id }, orderBy: { createdAt: "asc" }, take: 500 });
      return NextResponse.json({ campaign, logs, messageLogs: mlogs });
    }

    if (view === "callbacks") {
      const rows = await db.callbackRequest.findMany({ orderBy: { createdAt: "desc" }, take: 200 });
      return NextResponse.json({ callbacks: rows });
    }

    if (view === "mapping") {
      const filter = sp.get("filter") || "unmapped";
      const q = (sp.get("q") || "").trim().toLowerCase();
      const mappings = await db.customerLocationMapping.findMany({
        where: filter === "unmapped" ? { beltCode: "UNMAPPED" } : undefined,
        include: { customer: { select: { id: true, name: true, shopName: true, phone: true, city: true, status: true } } },
        orderBy: { updatedAt: "desc" },
        take: 400,
      });
      const rows = mappings
        .filter((m) => !q || (m.customer?.shopName || m.customer?.name || "").toLowerCase().includes(q) || (m.customer?.city || "").toLowerCase().includes(q))
        .map((m) => ({
          ...m,
          suggestion: suggestBelt(m.customer?.city || ""),
        }));
      const belts = await db.warehouseBelt.findMany({ include: { _count: { select: { towns: true } } } });
      const townCount = await db.routeTown.count();
      const stats = {
        total: await db.customer.count(),
        mapped: await db.customerLocationMapping.count({ where: { beltCode: { not: "UNMAPPED" } } }),
        unmapped: await db.customerLocationMapping.count({ where: { beltCode: "UNMAPPED" } }),
        manual: await db.customerLocationMapping.count({ where: { isManualOverride: true } }),
      };
      return NextResponse.json({ rows, belts, townCount, stats });
    }

    // overview
    const campaigns = await db.whatsappCampaign.findMany({ orderBy: { createdAt: "desc" }, take: 50 });
    const events = await db.erpTripEvent.findMany({ orderBy: { receivedAt: "desc" }, take: 30 });
    const callbacks = await db.callbackRequest.findMany({ orderBy: { createdAt: "desc" }, take: 50 });
    return NextResponse.json({
      campaigns,
      events,
      callbacks,
      waStatus: (await getWhatsAppStatus()).status,
      mappingStats: {
        total: await db.customer.count(),
        mapped: await db.customerLocationMapping.count({ where: { beltCode: { not: "UNMAPPED" } } }),
        unmapped: await db.customerLocationMapping.count({ where: { beltCode: "UNMAPPED" } }),
      },
      master: {
        belts: await db.warehouseBelt.count(),
        towns: await db.routeTown.count(),
        lastPoll: await db.setting.findUnique({ where: { key: "trip_poll_last_event_id" } }),
      },
    });
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : "overview failed", 500);
  }
}

export async function POST(req: NextRequest) {
  const unauthorized = requireAdmin(req);
  if (unauthorized) return unauthorized;
  try {
    const body = (await req.json()) as {
      action: string;
      // mapping override
      customerId?: string; beltCode?: string; routeCode?: string;
      // campaign actions
      campaignId?: string; eventId?: string;
      // callbacks
      callbackId?: string; status?: string; assignedManagerId?: string; notes?: string;
      // opt-out
      optOut?: boolean;
    };

    switch (body.action) {
      case "seed-master": {
        const r = await seedTripMaster();
        return NextResponse.json({ ok: true, ...r });
      }
      case "remap-customers": {
        const r = await autoMapAllCustomers();
        return NextResponse.json({ ok: true, ...r, unmappedRows: r.unmappedRows.slice(0, 50) });
      }
      case "override-mapping": {
        if (!body.customerId) return jsonError("customerId required");
        await mapCustomerRow(body.customerId, "", {
          manual: { beltCode: body.beltCode || "UNMAPPED", routeCode: body.routeCode || "" },
        });
        return NextResponse.json({ ok: true });
      }
      case "poll-now": {
        const r = await pollTripEvents();
        return NextResponse.json({ ok: true, ...r });
      }
      case "run-campaign": {
        if (!body.eventId) return jsonError("eventId required");
        const r = await processErpTripEvent(body.eventId);
        return NextResponse.json({ ok: true, ...r });
      }
      case "retry-campaign": {
        if (!body.campaignId) return jsonError("campaignId required");
        const r = await retryFailedSends(body.campaignId);
        return NextResponse.json({ ok: true, ...r });
      }
      case "update-callback": {
        if (!body.callbackId) return jsonError("callbackId required");
        await db.callbackRequest.update({
          where: { id: body.callbackId },
          data: {
            ...(body.status ? { status: body.status } : {}),
            ...(body.assignedManagerId !== undefined ? { assignedManagerId: body.assignedManagerId } : {}),
            ...(body.notes !== undefined ? { notes: body.notes } : {}),
            updatedAt: new Date(),
          },
        });
        return NextResponse.json({ ok: true });
      }
      case "toggle-optout": {
        if (!body.customerId) return jsonError("customerId required");
        await db.customer.update({ where: { id: body.customerId }, data: { whatsappOptOut: !!body.optOut } });
        return NextResponse.json({ ok: true });
      }
      default:
        return jsonError(`Unknown action "${body.action}"`);
    }
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : "action failed", 500);
  }
}
