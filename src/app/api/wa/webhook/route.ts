/**
 * WhatsApp webhook (PUBLIC route — Meta calls it directly):
 *   GET  — Meta subscription handshake: echoes hub.challenge when the
 *          hub.verify_token matches the `wa_verify_token` setting
 *          (WA-CRM module shows/regenerates that token).
 *   POST — inbound customer messages from the official Meta Cloud API
 *          (or a WACRM server proxying the same payload shape). Every message
 *          is stored in WaMessage (direction IN) and linked to the customer
 *          by phone so the WA-CRM inbox shows the full two-way conversation.
 */
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSetting } from "@/lib/settings";
import { logWaMessage } from "@/lib/whatsapp-gateway";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const mode = sp.get("hub.mode");
  const token = sp.get("hub.verify_token");
  const challenge = sp.get("hub.challenge");
  const expected = await getSetting("wa_verify_token", "");
  if (mode === "subscribe" && token && expected && token === expected && challenge) {
    return new NextResponse(challenge, { status: 200 });
  }
  return new NextResponse("Forbidden", { status: 403 });
}

type MetaWebhookBody = {
  object?: string;
  entry?: Array<{
    changes?: Array<{
      field?: string;
      value?: {
        contacts?: Array<{ profile?: { name?: string }; wa_id?: string }>;
        messages?: Array<{
          from?: string;
          id?: string;
          timestamp?: string;
          type?: string;
          text?: { body?: string };
          button?: { text?: string };
          image?: { caption?: string };
        }>;
      };
    }>;
  }>;
};

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as MetaWebhookBody;
    // ALWAYS 200 — Meta retries non-2xx aggressively; anything we can't parse we ack silently.
    for (const entry of body.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const value = change.value;
        if (!value?.messages?.length) continue;
        const contactName = value.contacts?.[0]?.profile?.name ?? "";
        for (const msg of value.messages) {
          const from = msg.from || "";
          const digits = from.replace(/\D/g, "");
          const phone = digits.length > 10 ? digits.slice(-10) : digits;
          if (!phone || !/^[6-9]/.test(phone)) continue;
          const bodyText =
            msg.text?.body ||
            msg.button?.text ||
            msg.image?.caption ||
            `[${msg.type || "media"} received]`;
          // de-dup on provider message id (Meta redelivers on timeout)
          if (msg.id) {
            const dupe = await db.waMessage.findFirst({ where: { waMessageId: msg.id }, select: { id: true } });
            if (dupe) continue;
          }
          // first inbound from an unknown number → remember the WhatsApp profile name
          await logWaMessage({
            phone,
            direction: "IN",
            body: contactName ? `[${contactName}] ${bodyText}`.slice(0, 4000) : bodyText,
            kind: "inbound",
            status: "RECEIVED",
            provider: "META",
            waMessageId: msg.id || "",
          });
        }
      }
    }
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: true });
  }
}
