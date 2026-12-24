/**
 * trip-poller.ts — polling fallback when ERP cannot reach the webhook.
 *
 * Two modes (ERP_TRIP_POLL_MODE):
 *  • "mysql" (default when ERP MySQL env is set) — READ-ONLY SELECTs on the
 *    ERP's B2bTripEvent table (assertReadOnly guards every statement; B2B
 *    never writes to ERP).
 *  • "http" — GET {ERP_TRIP_EVENTS_URL}?since=… (ERP API /api/v1/b2b/trip-events).
 *
 * Every fetched event lands in erp_trip_events (unique eventId = idempotent)
 * and is queued for the campaign engine. Cursor state lives in the Setting
 * table (trip_poll_last_event_id / trip_poll_last_ts).
 *
 * Trigger: POST/GET /api/cron/trip-poll (CRON_SECRET — Hostinger scheduler or
 * any 2-minute cron), or the admin "Poll now" button.
 */

import { db } from "@/lib/db";
import { erpQueryRetry, assertReadOnly, erpErrorText } from "./erp-mysql";
import { getSetting, setSetting } from "./settings";
import { processErpTripEvent } from "./trip-notify";

export type PollResult = {
  mode: string;
  fetched: number;
  inserted: number;
  duplicates: number;
  queued: number;
  skipped?: string;
  error?: string;
};

type ErpTripRow = {
  eventId: string;
  eventType?: string;
  firmId?: string;
  tripId: string;
  tripNumber?: string;
  routeId?: string;
  routeCode?: string;
  routeName?: string;
  warehouseCode?: string;
  beltCode?: string;
  status?: string;
  dispatchedAt?: string | Date;
  towns?: string[] | string;
};

/** Tolerant mapper: camelCase/snake_case, JSON or comma town strings. */
function mapRow(r: Record<string, unknown>): ErpTripRow | null {
  const g = (...keys: string[]) => {
    for (const k of keys) {
      const v = r[k] ?? r[k.toLowerCase()] ?? r[k.replace(/([A-Z])/g, (m) => `_${m.toLowerCase()}`)];
      if (v !== undefined && v !== null && v !== "") return v;
    }
    return undefined;
  };
  const tripId = (g("tripId", "trip_id") ?? g("id")) as string;
  if (!tripId) return null;
  let towns: string[] = [];
  const rawTowns = g("towns");
  if (Array.isArray(rawTowns)) towns = rawTowns.map(String);
  else if (typeof rawTowns === "string" && rawTowns.trim()) {
    try { const p = JSON.parse(rawTowns); if (Array.isArray(p)) towns = p.map(String); else towns = rawTowns.split(/[,;|]+/).map((s) => s.trim()).filter(Boolean); }
    catch { towns = rawTowns.split(/[,;|]+/).map((s) => s.trim()).filter(Boolean); }
  }
  const eventId = (g("eventId", "event_id") as string) || `poll:${tripId}:${String(g("dispatchedAt", "dispatched_at") ?? g("updatedAt", "updated_at") ?? "")}`;
  return {
    eventId: String(eventId),
    eventType: String(g("eventType", "event_type") || "trip.dispatched"),
    firmId: String(g("firmId", "firm_id") || ""),
    tripId: String(tripId),
    tripNumber: String(g("tripNumber", "trip_number") || ""),
    routeId: String(g("routeId", "route_id") || ""),
    routeCode: String(g("routeCode", "route_code") || ""),
    routeName: String(g("routeName", "route_name") || ""),
    warehouseCode: String(g("warehouseCode", "warehouse_code") || ""),
    beltCode: String(g("beltCode", "belt_code") || ""),
    status: String(g("status") || "DISPATCHED"),
    dispatchedAt: (g("dispatchedAt", "dispatched_at") as string | Date) || undefined,
    towns,
  };
}

async function storeAndQueue(row: ErpTripRow, raw: string, res: PollResult): Promise<boolean> {
  const dispatched = row.dispatchedAt ? new Date(row.dispatchedAt) : null;
  try {
    const created = await db.erpTripEvent.create({
      data: {
        eventId: row.eventId,
        eventType: row.eventType || "trip.dispatched",
        firmId: row.firmId || "",
        tripId: row.tripId || "",
        tripNumber: row.tripNumber || "",
        routeId: row.routeId || "",
        routeCode: row.routeCode || "",
        routeName: row.routeName || "",
        warehouseCode: row.warehouseCode || "",
        beltCode: row.beltCode || "",
        status: row.status || "DISPATCHED",
        dispatchedAt: dispatched && !isNaN(dispatched.getTime()) ? dispatched : null,
        townsJson: JSON.stringify(row.towns || []),
        rawPayload: raw.slice(0, 20000),
        processingStatus: "PENDING",
      },
    });
    res.inserted++;
    // background process — poller response must stay fast
    void processErpTripEvent(created.id)
      .catch((e) => console.error("[trip-poll] campaign failed:", e?.message || e));
    res.queued++;
    return true;
  } catch (e: unknown) {
    // P2002 = unique eventId → already stored (idempotency)
    if ((e as { code?: string })?.code === "P2002") { res.duplicates++; return false; }
    throw e;
  }
}

/** MySQL mode — read the ERP's B2bTripEvent table (read-only). */
async function pollMysql(res: PollResult): Promise<void> {
  const lastId = Number((await getSetting("trip_poll_last_event_id", "0")) || 0);
  const sql = `SELECT * FROM B2bTripEvent WHERE id > ${Number(lastId) || 0} ORDER BY id ASC LIMIT 50`;
  assertReadOnly(sql);
  let rows: Record<string, unknown>[];
  try {
    const [r] = await erpQueryRetry<Record<string, unknown>[]>(
      (pool) => pool.query(sql) as unknown as Promise<[Record<string, unknown>[], unknown]>,
      "trip-poll read B2bTripEvent",
    );
    rows = r || [];
  } catch (e) {
    const txt = erpErrorText(e);
    if (/doesn't exist|no such table/i.test(txt)) {
      res.skipped = "ERP table B2bTripEvent not created yet — ask ERP to expose it";
      return;
    }
    throw new Error(`ERP MySQL read failed: ${txt}`);
  }
  let maxId = lastId;
  for (const r of rows) {
    const id = Number(r.id ?? r.ID ?? 0);
    if (id > maxId) maxId = id;
    const mapped = mapRow(r);
    if (!mapped) continue;
    await storeAndQueue(mapped, JSON.stringify(r), res);
  }
  if (maxId > lastId) await setSetting("trip_poll_last_event_id", String(maxId));
}

/** HTTP mode — GET the ERP trip-events feed. */
async function pollHttp(res: PollResult): Promise<void> {
  const url = process.env.ERP_TRIP_EVENTS_URL;
  if (!url) throw new Error("ERP_TRIP_EVENTS_URL is not configured");
  const since = await getSetting("trip_poll_last_ts", "");
  const sep = url.includes("?") ? "&" : "?";
  const fetchUrl = since ? `${url}${sep}since=${encodeURIComponent(since)}` : url;
  const r = await fetch(fetchUrl, {
    headers: process.env.ERP_TRIP_EVENTS_KEY
      ? {
          // ERP expects X-B2B-TOKEN; x-erp-key kept for older feed builds
          "x-b2b-token": process.env.ERP_TRIP_EVENTS_KEY,
          "x-erp-key": process.env.ERP_TRIP_EVENTS_KEY,
        }
      : {},
    cache: "no-store",
  });
  if (!r.ok) throw new Error(`ERP events feed returned ${r.status}`);
  const body = (await r.json()) as { events?: Record<string, unknown>[]; trips?: Record<string, unknown>[] } | Record<string, unknown>[];
  const list = Array.isArray(body) ? body : body.events || body.trips || [];
  for (const raw of list) {
    const mapped = mapRow(raw);
    if (!mapped) continue;
    await storeAndQueue(mapped, JSON.stringify(raw), res);
  }
  await setSetting("trip_poll_last_ts", new Date().toISOString());
}

export async function pollTripEvents(): Promise<PollResult> {
  const res: PollResult = { mode: "", fetched: 0, inserted: 0, duplicates: 0, queued: 0 };
  const mode = process.env.ERP_TRIP_POLL_MODE || (process.env.ERP_MYSQL_HOST ? "mysql" : "off");
  res.mode = mode;
  if (mode === "off") { res.skipped = "polling disabled (ERP_TRIP_POLL_MODE=off)"; return res; }
  if (mode === "http") { await pollHttp(res); return res; }
  await pollMysql(res);
  return res;
}
