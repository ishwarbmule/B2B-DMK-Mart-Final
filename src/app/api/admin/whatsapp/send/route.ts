/** POST /api/admin/whatsapp/send — send one free-form WhatsApp text.
 *
 *  Body: { phone, message }. Used by the "Send Test Message" form on /admin/whatsapp so the
 *  admin can prove the connection end-to-end before relying on the automatic flows.
 *  Chain: Meta Cloud API free-form (needs the 24h reply window — the customer should have
 *  messaged our number within the last day) → free QR device (Baileys). Protected by the
 *  existing admin Bearer-token check (requireAdmin).
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, jsonError } from "@/lib/admin-auth";
import { normalizeIndianPhone } from "@/lib/whatsapp";
import { dispatchCustomText } from "@/lib/whatsapp-dispatch";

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

  try {
    const r = await dispatchCustomText(phone, message);
    if (!r.ok) {
      console.error(`[WA-TEST] send API failed for ${phone.replace(/\d(?=\d{4})/g, "*")}: ${r.error}`);
      return jsonError((r.error || "WhatsApp send failed").slice(0, 300), 503);
    }
    const to = normalizeIndianPhone(phone)?.slice(-10) || phone;
    return NextResponse.json({ ok: true, messageId: "", to, channel: r.channel });
  } catch (e) {
    // Never crash the page — log the raw cause for server.log and surface it cleanly.
    // 503 (JSON), never 502: the old 502 made every handled WhatsApp failure look like
    // a "Bad Gateway" in the browser console and sent us chasing a dead server.
    const raw = e instanceof Error ? e.message : String(e);
    console.error(`[WA-TEST] send API failed for ${phone.replace(/\d(?=\d{4})/g, "*")}: ${raw}`);
    return jsonError(raw.slice(0, 300) || "WhatsApp send failed", 503);
  }
}
