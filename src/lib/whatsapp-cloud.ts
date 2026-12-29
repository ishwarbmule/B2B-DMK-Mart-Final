/**
 * whatsapp-cloud.ts — Meta WhatsApp Cloud API (the OFFICIAL channel).
 *
 * The easy, ban-proof replacement for the QR device on automatic flows:
 *  • no socket running inside the Next.js server (no crashes, no 502 storms)
 *  • no QR scan, no stale links, no "Bad Request"
 *  • business-initiated messages go as APPROVED templates (dmk_order_placed /
 *    dmk_order_status / dmk_otp — see docs/whatsapp-cloud-setup.md)
 *  • free-form text is allowed only inside the 24-hour customer-service window
 *    (the customer messaged the business number within the last 24h)
 *
 * Config (Hostinger env): WHATSAPP_CLOUD_TOKEN + WHATSAPP_CLOUD_PHONE_NUMBER_ID.
 * When either is missing the whole module reports unconfigured and the dispatch
 * chain (src/lib/whatsapp-dispatch.ts) simply uses the free Baileys QR device.
 *
 * 502/504 lesson applied: ONE Graph call = one hard 15s deadline. A slow Meta
 * round-trip can never hang the HTTP route into the Hostinger proxy.
 */
import { normalizeIndianPhone } from "./whatsapp";

const GRAPH_VERSION = "v23.0";
const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;
const SEND_DEADLINE_MS = 15_000;

export type CloudResult = { ok: boolean; messageId?: string; error?: string; code?: number };

export function cloudConfigured(): boolean {
  return Boolean(process.env.WHATSAPP_CLOUD_TOKEN && process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID);
}

/** Masked info for the admin UI — never leaks the token. */
export function cloudStatus(): { configured: boolean; phoneNumberIdMasked: string; graphVersion: string } {
  const id = process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID || "";
  return {
    configured: cloudConfigured(),
    phoneNumberIdMasked: id ? `${id.slice(0, 3)}…${id.slice(-4)}` : "",
    graphVersion: GRAPH_VERSION,
  };
}

/** Translate the common Graph API rejections into something the admin can act on. */
function cloudErrorHint(code: number | undefined, raw: string): string {
  const r = raw || "";
  if (code === 131047 || /re-?engagement/i.test(r))
    return "outside the 24-hour reply window — free-form texts are only allowed after the customer messages our WhatsApp number; automatic order/OTP flows use templates so they are unaffected";
  if (code === 131026 || /undeliverable/i.test(r))
    return "WhatsApp could not deliver to this number (not on WhatsApp, or the test number's allow-list is missing it)";
  if (code === 401 || code === 403 || /token|auth/i.test(r))
    return "the Cloud API token was rejected — re-check WHATSAPP_CLOUD_TOKEN (permissions whatsapp_business_messaging) and the phone-number id";
  if (code === 470 || /template/i.test(r) && /not.*approved|doesnot? exist/i.test(r))
    return `template not approved/missing — create it in WhatsApp Manager (docs/whatsapp-cloud-setup.md): ${r.slice(0, 120)}`;
  return r.slice(0, 300);
}

/** ONE Graph API call with a hard deadline + normalized errors. Never throws. */
async function graphSend(payload: Record<string, unknown>): Promise<CloudResult> {
  const token = process.env.WHATSAPP_CLOUD_TOKEN || "";
  const phoneId = process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID || "";
  if (!token || !phoneId) {
    return { ok: false, error: "Cloud API not configured — WHATSAPP_CLOUD_TOKEN / WHATSAPP_CLOUD_PHONE_NUMBER_ID missing" };
  }
  try {
    const res = await fetch(`${GRAPH_BASE}/${phoneId}/messages`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(SEND_DEADLINE_MS),
    });
    const data = (await res.json().catch(() => ({}))) as {
      messages?: { id: string }[];
      error?: { message?: string; code?: number };
    };
    if (!res.ok || data.error) {
      const code = typeof data.error?.code === "number" ? data.error.code : res.status;
      const error = cloudErrorHint(code, data.error?.message || `HTTP ${res.status}`);
      console.warn(`[WA-CLOUD] send failed (code ${code}): ${error}`);
      return { ok: false, code, error };
    }
    return { ok: true, messageId: data.messages?.[0]?.id || "" };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const error = /timeout|abort/i.test(msg)
      ? `Graph API did not respond within ${SEND_DEADLINE_MS / 1000}s — network hiccup, try again`
      : msg.slice(0, 300);
    console.warn(`[WA-CLOUD] send error: ${error}`);
    return { ok: false, error };
  }
}

/* ── Approved templates (must match WhatsApp Manager EXACTLY — see docs) ───── */

export const CLOUD_TEMPLATES = {
  ORDER_PLACED: "dmk_order_placed",
  ORDER_STATUS: "dmk_order_status",
  OTP: "dmk_otp",
} as const;

const TEMPLATE_LANG = "en";

/** digits-only recipient — Graph API wants 91XXXXXXXXXX, same normalization as the QR device */
function toGraphPhone(phone: string): string | null {
  return normalizeIndianPhone(phone);
}

export async function sendCloudTemplate(phone: string, templateName: string, bodyParams: string[]): Promise<CloudResult> {
  const to = toGraphPhone(phone);
  if (!to) return { ok: false, error: `invalid WhatsApp number "${phone}" — enter a 10-digit Indian mobile` };
  const result = await graphSend({
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to,
    type: "template",
    template: {
      name: templateName,
      language: { code: TEMPLATE_LANG },
      components: bodyParams.length
        ? [{ type: "body", parameters: bodyParams.map((t) => ({ type: "text", text: String(t) })) }]
        : [],
    },
  });
  if (result.ok) console.log(`[WA-CLOUD] template ${templateName} sent to +91${to.slice(2, 7)}… (id ${result.messageId || "n/a"})`);
  return result;
}

/** Free-form text — only delivers inside the 24-hour customer-service window. */
export async function sendCloudText(phone: string, text: string): Promise<CloudResult> {
  const to = toGraphPhone(phone);
  if (!to) return { ok: false, error: `invalid WhatsApp number "${phone}" — enter a 10-digit Indian mobile` };
  const result = await graphSend({
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to,
    type: "text",
    text: { preview_url: false, body: text.slice(0, 4000) },
  });
  if (result.ok) console.log(`[WA-CLOUD] free-form text sent to +91${to.slice(2, 7)}… (id ${result.messageId || "n/a"})`);
  return result;
}

/* ── Parameter builders — ORDER must match the approved template bodies ─────── */

/** dmk_order_placed body: Namaste {{1}}! Your DMK Mart order {{2}} (₹{{3}}, {{4}} items)
 *  is received and awaiting confirmation. We will update you shortly. Help: {{5}} */
export function buildOrderPlacedParams(v: {
  customerName: string; invoiceNo: string; totalAmount: number; itemCount: number; help: string;
}): string[] {
  return [
    (v.customerName || "customer").trim() || "customer",
    String(v.invoiceNo || "").trim() || "—",
    Number(v.totalAmount || 0).toLocaleString("en-IN"),
    String(Math.max(1, Math.round(Number(v.itemCount) || 1))),
    (v.help || "DMK Mart support").trim(),
  ];
}

/** dmk_order_status body: Namaste {{1}}! Your DMK Mart order {{2}} is now {{3}}. {{4}} Help: {{5}} */
export function buildOrderStatusParams(v: {
  customerName: string; invoiceNo: string; status: string; extra: string; help: string;
}): string[] {
  return [
    (v.customerName || "customer").trim() || "customer",
    String(v.invoiceNo || "").trim() || "—",
    String(v.status || "").toUpperCase() || "UPDATED",
    (v.extra || "").trim() || "Thank you for your business.",
    (v.help || "DMK Mart support").trim(),
  ];
}

/** dmk_otp (AUTHENTICATION) body: {{1}} is your verification code for DMK Mart.
 *  It expires in {{2}} minutes. (validity toggle = 10 minutes) */
export function buildOtpParams(code: string): string[] {
  return [String(code || "").trim() || "000000", "10"];
}
