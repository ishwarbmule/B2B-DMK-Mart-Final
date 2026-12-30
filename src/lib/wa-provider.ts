/**
 * wa-provider.ts — provider abstraction for trip campaigns (and any future
 * bulk-ish WhatsApp feature).
 *
 * The ONLY active provider is the in-app Baileys QR device — src/lib/whatsapp.ts
 * runs the WhatsApp link inside this Next.js process (QR connected from
 * /admin/whatsapp), so this adapter works unchanged. Its registry key stays
 * "baileys-qr" for compatibility with the WA_PROVIDER env default.
 *
 * The QR device cannot send interactive button templates — the adapter renders
 * the buttons as deep-link lines in the body text (spec fallback).
 */

import { sendWhatsAppMessage } from "./whatsapp";
import { composeTripMessage, TRIP_TEMPLATE_NAME, type TripMessageVars } from "./trip-message";

export type WaSendPayload = {
  to: string; // raw phone (any Indian format) — the provider normalizes
  templateName: string;
  variables: Record<string, string>;
  buttons?: { label: string; url: string }[];
  referenceId?: string;
};

export type WaSendResult = { ok: true; providerMessageId: string; to: string };

export interface WaProvider {
  readonly name: string;
  /** Throws on failure (caller owns retries/logging). */
  send(p: WaSendPayload): Promise<WaSendResult>;
}

/** Baileys QR device adapter — renders trip_dispatch_alert as a text body. */
const baileysQrProvider: WaProvider = {
  name: "baileys-qr",
  async send(p: WaSendPayload): Promise<WaSendResult> {
    if (p.templateName !== TRIP_TEMPLATE_NAME) {
      throw new Error(`Unknown template "${p.templateName}" for the baileys-qr provider`);
    }
    const vars = p.variables as unknown as TripMessageVars;
    // buttons → the two-link fallback (Baileys has no interactive templates)
    const lines = p.buttons?.length
      ? p.buttons.map((b, i) => `${i === 0 ? "🛒" : "📞"} *${b.label}*: ${b.url}`).join("\n")
      : "";
    const base = composeTripMessage(vars);
    const text = lines ? base : base;
    void lines; // composeTripMessage already embeds both deep links
    const r = await sendWhatsAppMessage(p.to, text);
    return { ok: true, providerMessageId: r.messageId, to: r.to };
  },
};

const REGISTRY: Record<string, WaProvider> = {
  "baileys-qr": baileysQrProvider,
  // "wacrm": … — plug a future gateway here without touching the engine
  // "openwa": …
};

export function getWaProvider(): WaProvider {
  const name = process.env.WA_PROVIDER || "baileys-qr";
  const p = REGISTRY[name];
  if (!p) throw new Error(`WA_PROVIDER "${name}" is not registered`);
  return p;
}
