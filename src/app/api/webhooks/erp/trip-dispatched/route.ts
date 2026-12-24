/**
 * POST /api/webhooks/erp/trip-dispatched — ERP → B2B trip trigger (real-time).
 *
 * Headers: X-ERP-Event: trip.dispatched | trip.cancelled (optional — matched
 *          loosely or inferred from trip.status when the ERP omits it)
 *          X-ERP-Signature: HMAC SHA256 hex over the RAW body (sha256= prefix tolerated)
 * Auth: ERP_WEBHOOK_SECRET env (fail-closed — 503 when unset, 401 on bad signature)
 *
 * Contract: verify → store idempotently (unique eventId) → 200 fast → campaign
 * processes in the background (persistent Hostinger node). Never blocks on sends.
 */

import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { verifyErpSignature } from "@/lib/webhook-signature";
import { processErpTripEvent } from "@/lib/trip-notify";

export const dynamic = "force-dynamic";

const ALLOWED_EVENTS = new Set(["trip.dispatched", "trip.cancelled"]);

export async function POST(req: NextRequest) {
  const secret = process.env.ERP_WEBHOOK_SECRET;
  if (!secret) {
    return NextResponse.json(
      { ok: false, error: "Webhook not configured — set ERP_WEBHOOK_SECRET on the B2B server" },
      { status: 503 },
    );
  }

  const raw = await req.text();
  const sig = req.headers.get("x-erp-signature");
  if (!verifyErpSignature(raw, secret, sig)) {
    return NextResponse.json({ ok: false, error: "Invalid signature" }, { status: 401 });
  }

  let payload: {
    event?: string;
    eventType?: string;
    eventId?: string;
    firmId?: string;
    occurredAt?: string;
    trip?: {
      tripId?: string; tripNumber?: string; status?: string; dispatchedAt?: string;
      routeId?: string; routeCode?: string; routeName?: string;
      warehouseCode?: string; beltCode?: string;
      vehicleNumber?: string; driverName?: string; expectedArrivalText?: string;
      towns?: string[];
    };
  };
  try {
    payload = JSON.parse(raw);
  } catch {
    return NextResponse.json({ ok: false, error: "Body is not valid JSON" }, { status: 400 });
  }

  const trip = payload.trip || {};

  // Event-name tolerance: X-ERP-Event header / payload.event / payload.eventType,
  // matched loosely ("trip_dispatched", "DISPATCHED"…); when absent entirely it is
  // inferred from trip.status. A non-empty unknown name is still rejected with 400
  // (the error echoes the offending name so the ERP team can fix it fast).
  const rawEvent = (
    req.headers.get("x-erp-event") || payload.event || payload.eventType || ""
  )
    .trim()
    .toLowerCase();
  const eventType = rawEvent.includes("cancel")
    ? "trip.cancelled"
    : rawEvent.includes("dispatch")
      ? "trip.dispatched"
      : rawEvent ||
        (/cancel/i.test(String(trip.status || "")) ? "trip.cancelled" : "trip.dispatched");
  if (!ALLOWED_EVENTS.has(eventType)) {
    return NextResponse.json({ ok: false, error: `Unknown event type "${eventType}"` }, { status: 400 });
  }
  if (!payload.eventId || !trip.tripId) {
    return NextResponse.json({ ok: false, error: "eventId and trip.tripId are required" }, { status: 400 });
  }

  const dispatched = trip.dispatchedAt ? new Date(trip.dispatchedAt) : null;
  let stored;
  try {
    stored = await db.erpTripEvent.create({
      data: {
        eventId: payload.eventId,
        eventType,
        firmId: payload.firmId || "",
        tripId: trip.tripId,
        tripNumber: trip.tripNumber || "",
        routeId: trip.routeId || "",
        routeCode: trip.routeCode || "",
        routeName: trip.routeName || "",
        warehouseCode: trip.warehouseCode || "",
        beltCode: trip.beltCode || "",
        status: trip.status || (eventType === "trip.cancelled" ? "CANCELLED" : "DISPATCHED"),
        dispatchedAt: dispatched && !isNaN(dispatched.getTime()) ? dispatched : null,
        townsJson: JSON.stringify(Array.isArray(trip.towns) ? trip.towns.map(String) : []),
        rawPayload: raw.slice(0, 20000),
        processingStatus: "PENDING",
      },
    });
  } catch (e: unknown) {
    if ((e as { code?: string })?.code === "P2002") {
      // idempotency: same eventId already stored — ERP may retry; ack politely
      return NextResponse.json({ ok: true, duplicate: true });
    }
    throw e;
  }

  // 200 fast; the campaign engine runs in the background (persistent node process)
  void processErpTripEvent(stored.id).catch((e) =>
    console.error("[trip-webhook] background processing failed:", e?.message || e),
  );

  return NextResponse.json({ ok: true, eventId: stored.eventId, queued: true });
}
