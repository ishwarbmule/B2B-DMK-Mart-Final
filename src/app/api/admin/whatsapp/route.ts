/** GET/POST /api/admin/whatsapp — the WhatsApp QR-device connection endpoint (Baileys).
 *
 *  GET   → getWhatsAppStatus(): { ok, status, qrDataUrl, phoneNumber, hasSavedSession, lastConnectedAt }
 *  POST  → { action: "connect" | "disconnect" } — start/stop the linked device, returns updated status.
 *
 *  The admin UI (/admin/whatsapp) polls GET every 3s while connecting/qr so the rotated
 *  pairing QR keeps refreshing until the phone links it via WhatsApp → Linked Devices.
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
  return NextResponse.json({ ok: true, ...getWhatsAppStatus(), cloud: cloudStatus() });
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
