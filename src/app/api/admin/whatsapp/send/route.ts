/** POST /api/admin/whatsapp/send — send one free-form WhatsApp text through the linked QR device.
 *
 *  Body: { phone, message }. Used by the "Send Test Message" form on /admin/whatsapp so the
 *  admin can prove the connection end-to-end before relying on the automatic flows.
 *  Protected by the existing admin Bearer-token check (requireAdmin).
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, jsonError } from "@/lib/admin-auth";
import { sendWhatsAppMessage, getWhatsAppStatus } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const unauthorized = requireAdmin(req);
  if (unauthorized) return unauthorized;
  const body = await req.json().catch(() => ({} as Record<string, unknown>));

  const phone = String(body.phone || "").trim();
  const message = String(body.message || "").trim();
  if (!phone) return jsonError("Phone number is required", 400);
  if (!message) return jsonError("Message is empty", 400);
  if (getWhatsAppStatus().status !== "connected") {
    return jsonError("WhatsApp device is not connected — scan the QR code first", 400);
  }

  try {
    const res = await sendWhatsAppMessage(phone, message);
    return NextResponse.json({ ok: true, messageId: res.messageId, to: res.to });
  } catch (e) {
    // Never crash the page — log the raw cause for server.log and surface it cleanly.
    // 503 (JSON), never 502: the old 502 made every handled WhatsApp failure look like
    // a "Bad Gateway" in the browser console and sent us chasing a dead server.
    const raw = e instanceof Error ? e.message : String(e);
    console.error(`[WA-QR] send API failed for ${phone.replace(/\d(?=\d{4})/g, "*")}: ${raw}`);
    return jsonError(raw.slice(0, 300) || "WhatsApp send failed", 503);
  }
}
