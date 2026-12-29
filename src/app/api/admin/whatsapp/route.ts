/** GET/POST /api/admin/whatsapp — the WhatsApp Gateway connection endpoint.
 *
 *  GET   → await getWhatsAppStatus(): { ok, status, phoneNumber, hasSavedSession, gateway: { configured, url, sessionName, sessionStatus, error? } }
 *  POST  → { action: "connect" | "disconnect" } — start/logout the gateway session, returns updated status.
 *
 *  The WhatsApp link itself lives in the separate WhatsGateway pm2 app (port 3001,
 *  https://wa.dmkmart.com) — the admin scans the QR inside the GATEWAY dashboard, not
 *  here. This endpoint only mirrors the session health and can start/logout it.
 *  Protected by the existing admin Bearer-token check (requireAdmin — HMAC token from
 *  POST /api/admin/login; next-auth is not wired in this project).
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, jsonError } from "@/lib/admin-auth";
import { getWhatsAppStatus, connectWhatsApp, disconnectWhatsApp } from "@/lib/whatsapp";
import { cloudStatus } from "@/lib/whatsapp-cloud";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const unauthorized = requireAdmin(req);
  if (unauthorized) return unauthorized;
  return NextResponse.json({ ok: true, ...(await getWhatsAppStatus()), cloud: cloudStatus() });
}

export async function POST(req: NextRequest) {
  const unauthorized = requireAdmin(req);
  if (unauthorized) return unauthorized;
  const body = await req.json().catch(() => ({}));

  const action = String(body.action || "");
  if (action === "connect") {
    const status = await connectWhatsApp();
    return NextResponse.json({ ok: true, ...status });
  }
  if (action === "disconnect") {
    const status = await disconnectWhatsApp();
    return NextResponse.json({ ok: true, ...status });
  }
  return jsonError("Unknown action — use connect | disconnect", 400);
}
