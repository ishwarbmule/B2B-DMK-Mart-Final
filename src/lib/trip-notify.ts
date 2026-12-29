/**
 * trip-notify.ts — the campaign engine.
 *
 * processErpTripEvent(eventRowId):
 *   1. load the stored ErpTripEvent (idempotency gate: only PENDING/FAILED rows process)
 *   2. trip.cancelled → cancel any queued/running campaign, mark event SKIPPED
 *   3. find eligible customers (trip-matching) → TripNotificationLog rows with a
 *      UNIQUE (erpTripId, customerId) constraint = the duplicate guarantee
 *   4. offer summary from B2B catalog (belt/warehouse offers → generic fallback)
 *   5. send via the provider abstraction with 3 exponential-backoff attempts and
 *      human-like inter-customer pacing; every result lands in WhatsappMessageLog
 *   6. counts + statuses; events with the QR device offline park back to PENDING
 *
 * ERP is never written to. WhatsApp failures NEVER throw out of this module.
 */

import { db } from "@/lib/db";
import { getWaProvider } from "./wa-provider";
import { getWhatsAppStatus } from "./whatsapp";
import { findTripTargets, type MatchedCustomer } from "./trip-matching";
import { composeTripMessage, tripOrderLink, tripCallbackLink, TRIP_TEMPLATE_NAME } from "./trip-message";

const SEND_ATTEMPTS = 3;
const BACKOFF_MS = [1500, 3000, 6000];
const INTER_CUSTOMER_PACING_MS = [1200, 2600]; // on top of sendWhatsAppMessage's own human pause

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const jitter = ([min, max]: number[]) => Math.floor(min + Math.random() * (max - min));

/** Top 3–5 relevant products for a belt/warehouse: prefer live offers, then
 *  featured, then anything stocked at that godown. Generic text when empty. */
async function buildOfferSummary(warehouseCode: string, beltCode: string): Promise<string> {
  try {
    const whCode = (warehouseCode || "").trim().toLowerCase();
    const warehouses = await db.warehouse.findMany({ where: { active: true }, select: { id: true, name: true, code: true, city: true } });
    const wh =
      warehouses.find((w) => (w.code || "").toLowerCase() === whCode) ||
      warehouses.find((w) => (w.name || "").toLowerCase().includes(whCode) && whCode) ||
      warehouses.find((w) => (beltCode === "PUNE" && (w.name || "").toLowerCase().includes("pune")) ||
        (beltCode === "KOLHAR" && /kolhar|nagar/.test((w.name || "").toLowerCase()))) ||
      null;
    const stockFilter = wh ? { warehouseStocks: { some: { warehouseId: wh.id, qty: { gt: 0 } } } } : {};

    const offerProducts = await db.product.findMany({
      where: { active: true, dealPrice: { gt: 0 }, ...stockFilter },
      select: { id: true, name: true, dealPrice: true, mrp: true, unit: true },
      take: 4,
      orderBy: { updatedAt: "desc" },
    });
    if (offerProducts.length) {
      return offerProducts
        .map((p) => `• ${p.name} — ₹${p.dealPrice}/${p.unit || "unit"} (MRP ₹${p.mrp})`)
        .join("\n");
    }
    const featured = await db.product.findMany({
      where: { active: true, isFeatured: true, ...stockFilter },
      select: { id: true, name: true, dealerPrice: true, unit: true },
      take: 4,
      orderBy: { updatedAt: "desc" },
    });
    if (featured.length) {
      return featured.map((p) => `• ${p.name} — ₹${p.dealerPrice}/${p.unit || "unit"}`).join("\n");
    }
  } catch {
    // catalog hiccup must never block the campaign
  }
  return "Fresh stock available for your area. Order now.";
}

function townsSummary(towns: string[], routeName: string): string {
  if (towns.length) return towns.slice(0, 8).join(", ") + (towns.length > 8 ? ` +${towns.length - 8} more` : "");
  return routeName || "your route";
}

/** Send one customer's message with retries + backoff. Returns the result. */
async function sendWithRetry(
  target: MatchedCustomer,
  vars: Record<string, string>,
  orderLink: string,
  callbackLink: string,
): Promise<{ ok: boolean; providerMessageId: string; error: string; attempts: number; variablesJson: string }> {
  const provider = getWaProvider();
  const variablesJson = JSON.stringify(vars);
  let attempts = 0;
  let lastError = "";
  for (let attempt = 1; attempt <= SEND_ATTEMPTS; attempt++) {
    attempts = attempt;
    try {
      const r = await provider.send({
        to: target.phone,
        templateName: TRIP_TEMPLATE_NAME,
        variables: vars,
        buttons: [
          { label: "Put Your Order", url: orderLink },
          { label: "Get a Call", url: callbackLink },
        ],
        referenceId: target.customerId,
      });
      return { ok: true, providerMessageId: r.providerMessageId, error: "", attempts, variablesJson };
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
      if (attempt < SEND_ATTEMPTS) await sleep(BACKOFF_MS[attempt - 1] + Math.floor(Math.random() * 500));
    }
  }
  return { ok: false, providerMessageId: "", error: lastError, attempts, variablesJson };
}

/** Process one stored trip event → campaign → sends. Never throws. */
export async function processErpTripEvent(eventRowId: string): Promise<{ status: string; detail: string }> {
  const event = await db.erpTripEvent.findUnique({ where: { id: eventRowId } });
  if (!event) return { status: "FAILED", detail: "event row missing" };
  if (event.processingStatus === "COMPLETED" || event.processingStatus === "SKIPPED") {
    return { status: event.processingStatus, detail: "already processed" };
  }

  const towns: string[] = JSON.parse(event.townsJson || "[]");
  const isCancellation = event.eventType === "trip.cancelled" || event.status === "CANCELLED";

  if (isCancellation) {
    // cancel any campaign that has not finished sending
    const camp = await db.whatsappCampaign.findUnique({ where: { tripEventId: event.id } });
    if (camp && (camp.status === "PENDING" || camp.status === "RUNNING")) {
      await db.whatsappCampaign.update({ where: { id: camp.id }, data: { status: "FAILED", completedAt: new Date() } });
      await db.tripNotificationLog.updateMany({
        where: { campaignId: camp.id, status: "PENDING" },
        data: { status: "SKIPPED" },
      });
    }
    await db.erpTripEvent.update({
      where: { id: event.id },
      data: { processingStatus: "SKIPPED", processedAt: new Date(), processingError: `trip cancelled (ERP ${event.tripNumber})` },
    });
    return { status: "SKIPPED", detail: "trip cancelled" };
  }

  try {
    await db.erpTripEvent.update({ where: { id: event.id }, data: { processingStatus: "PROCESSING" } });

    // Gateway session offline → park everything back to PENDING (no retry burn)
    if ((await getWhatsAppStatus()).status !== "connected") {
      await db.erpTripEvent.update({
        where: { id: event.id },
        data: { processingStatus: "PENDING", processingError: "WhatsApp Gateway session offline — campaign queued; retry when the session connects or via admin" },
      });
      return { status: "PENDING", detail: "device offline — queued" };
    }

    const match = await findTripTargets({ tripId: event.tripId, routeCode: event.routeCode, beltCode: event.beltCode, towns });

    const campaign = await db.whatsappCampaign.upsert({
      where: { tripEventId: event.id },
      create: {
        tripEventId: event.id,
        erpTripId: event.tripId,
        tripNumber: event.tripNumber,
        routeCode: event.routeCode,
        routeName: event.routeName,
        warehouseCode: event.warehouseCode,
        beltCode: event.beltCode,
        templateName: TRIP_TEMPLATE_NAME,
        totalTargetCustomers: match.targets.length,
        status: "RUNNING",
      },
      update: { status: "RUNNING", totalTargetCustomers: match.targets.length },
    });

    const offer = await buildOfferSummary(event.warehouseCode, event.beltCode);
    let payloadTrip: { vehicleNumber?: string; driverName?: string; expectedArrivalText?: string } = {};
    try { payloadTrip = JSON.parse(event.rawPayload || "{}")?.trip || {}; } catch {}
    let sent = 0, failed = 0;

    for (const target of match.targets) {
      // per-customer dedup: unique (erpTripId, customerId) — re-runs skip quietly
      let nlog;
      try {
        nlog = await db.tripNotificationLog.create({
          data: { tripEventId: event.id, erpTripId: event.tripId, customerId: target.customerId, whatsappNumber: target.phone, campaignId: campaign.id, status: "PENDING" },
        });
      } catch {
        failed++; // unique violation → already notified for this trip
        continue;
      }

      const orderLink = tripOrderLink(event.tripId, target.customerId, nlog.id);
      const callbackLink = tripCallbackLink(event.tripId, target.customerId, nlog.id);
      const vars = {
        customer_name: target.shopName || target.name,
        route_name: event.routeName || event.routeCode || "your delivery route",
        vehicle_number: payloadTrip.vehicleNumber || "—",
        driver_name: payloadTrip.driverName || "our driver",
        towns_summary: townsSummary(towns, event.routeName),
        expected_arrival: payloadTrip.expectedArrivalText || "today",
        offer_summary: offer,
        order_link: orderLink,
        callback_link: callbackLink,
      };

      const mlog = await db.whatsappMessageLog.create({
        data: {
          campaignId: campaign.id, notificationLogId: nlog.id, customerId: target.customerId,
          whatsappNumber: target.phone, provider: getWaProvider().name, messageTemplate: TRIP_TEMPLATE_NAME,
          variablesJson: JSON.stringify(vars), sendStatus: "PENDING",
        },
      });

      const res = await sendWithRetry(target, vars, orderLink, callbackLink);
      await db.whatsappMessageLog.update({
        where: { id: mlog.id },
        data: {
          sendStatus: res.ok ? "SENT" : "FAILED",
          providerMessageId: res.providerMessageId,
          attempts: res.attempts,
          errorMessage: res.error.slice(0, 300),
          updatedAt: new Date(),
        },
      });
      await db.tripNotificationLog.update({ where: { id: nlog.id }, data: { status: res.ok ? "SENT" : "FAILED" } });
      if (res.ok) sent++; else failed++;

      await sleep(jitter(INTER_CUSTOMER_PACING_MS)); // campaign-level anti-ban pacing
    }

    const status = sent > 0 && failed > 0 ? "PARTIALLY_FAILED" : failed > 0 && sent === 0 ? "FAILED" : "COMPLETED";
    await db.whatsappCampaign.update({
      where: { id: campaign.id },
      data: { sentCount: sent, failedCount: failed, status, completedAt: status === "COMPLETED" || status === "PARTIALLY_FAILED" || status === "FAILED" ? new Date() : null },
    });
    await db.erpTripEvent.update({
      where: { id: event.id },
      data: { processingStatus: "COMPLETED", processedAt: new Date(), processingError: failed ? `${failed} sends failed (retryable in admin)` : "" },
    });
    return { status: "COMPLETED", detail: `sent=${sent} failed=${failed}` };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await db.erpTripEvent.update({ where: { id: event.id }, data: { processingStatus: "FAILED", processedAt: new Date(), processingError: msg.slice(0, 300) } }).catch(() => {});
    return { status: "FAILED", detail: msg.slice(0, 200) };
  }
}

/** Admin "Retry failed" — re-send every FAILED notification of a campaign. */
export async function retryFailedSends(campaignId: string): Promise<{ retried: number; sent: number; failed: number }> {
  const campaign = await db.whatsappCampaign.findUnique({ where: { id: campaignId } });
  if (!campaign) throw new Error("Campaign not found");
  const event = await db.erpTripEvent.findUnique({ where: { id: campaign.tripEventId } });
  if (!event) throw new Error("Trip event missing");

  if ((await getWhatsAppStatus()).status !== "connected") throw new Error("WhatsApp Gateway session is offline — connect it first (Admin → WhatsApp Gateway)");

  const failedLogs = await db.tripNotificationLog.findMany({ where: { campaignId, status: "FAILED" } });
  const towns: string[] = JSON.parse(event.townsJson || "[]");
  const offer = await buildOfferSummary(event.warehouseCode, event.beltCode);
  let sent = 0, failed = 0;

  for (const nlog of failedLogs) {
    const customer = await db.customer.findUnique({ where: { id: nlog.customerId }, select: { id: true, name: true, shopName: true, phone: true, city: true } });
    if (!customer) continue;
    const target: MatchedCustomer = {
      customerId: customer.id, name: customer.name, shopName: customer.shopName, phone: customer.phone,
      city: customer.city, beltCode: event.beltCode, routeCode: event.routeCode, matchMethod: "RETRY", matchedTown: "", confidence: 1,
    };
    const orderLink = tripOrderLink(event.tripId, target.customerId, nlog.id);
    const callbackLink = tripCallbackLink(event.tripId, target.customerId, nlog.id);
    const vars = {
      customer_name: target.shopName || target.name,
      route_name: event.routeName || event.routeCode || "your delivery route",
      vehicle_number: "—", driver_name: "our driver",
      towns_summary: townsSummary(towns, event.routeName),
      expected_arrival: "today",
      offer_summary: offer,
      order_link: orderLink,
      callback_link: callbackLink,
    };
    const mlog = await db.whatsappMessageLog.findFirst({ where: { notificationLogId: nlog.id }, orderBy: { createdAt: "desc" } });
    const res = await sendWithRetry(target, vars, orderLink, callbackLink);
    if (mlog) {
      await db.whatsappMessageLog.update({
        where: { id: mlog.id },
        data: { sendStatus: res.ok ? "SENT" : "FAILED", providerMessageId: res.providerMessageId, attempts: res.attempts, errorMessage: res.error.slice(0, 300), updatedAt: new Date() },
      });
    }
    await db.tripNotificationLog.update({ where: { id: nlog.id }, data: { status: res.ok ? "SENT" : "FAILED" } });
    if (res.ok) sent++; else failed++;
    await sleep(jitter(INTER_CUSTOMER_PACING_MS));
  }

  const totalSent = campaign.sentCount + sent;
  const totalFailed = Math.max(0, campaign.failedCount - sent);
  const status = totalFailed > 0 && totalSent > 0 ? "PARTIALLY_FAILED" : totalFailed > 0 ? "FAILED" : "COMPLETED";
  await db.whatsappCampaign.update({
    where: { id: campaignId },
    data: { sentCount: totalSent, failedCount: totalFailed, status, completedAt: new Date() },
  });
  return { retried: failedLogs.length, sent, failed };
}
