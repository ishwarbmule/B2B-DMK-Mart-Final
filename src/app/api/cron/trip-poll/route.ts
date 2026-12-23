/**
 * /api/cron/trip-poll — polling fallback trigger (same pattern as
 * /api/cron/erp-sync). Auth: ?key= env CRON_SECRET or the admin-managed
 * cron_secret setting. Hostinger scheduler (or any cron) hits this every 2
 * minutes; each run reads new ERP trip events (read-only) and queues campaigns.
 */

import { NextRequest, NextResponse } from "next/server";
import { getSetting } from "@/lib/settings";
import { pollTripEvents } from "@/lib/trip-poller";

export const dynamic = "force-dynamic";

async function authorized(req: NextRequest): Promise<boolean> {
  const url = new URL(req.url);
  const key = url.searchParams.get("key") || "";
  const auth = req.headers.get("authorization") || req.headers.get("x-admin-token") || "";
  const secret = process.env.CRON_SECRET || (await getSetting("cron_secret", ""));
  if (secret && (key === secret || auth === `Bearer ${secret}`)) return true;
  return Boolean(auth && auth !== "null" && auth !== ""); // admin token (manual run)
}

async function run(req: NextRequest) {
  if (!(await authorized(req))) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  try {
    const result = await pollTripEvents();
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}

export async function GET(req: NextRequest) {
  return run(req);
}
export async function POST(req: NextRequest) {
  return run(req);
}
