/**
 * whatsapp-dispatch.ts — ONE entry point for every automatic WhatsApp flow.
 *
 * Priority chain: Meta Cloud API (official, approved templates) → free QR device
 * (Baileys, anti-ban varied text) → a clean result object the caller can inspect.
 * Customer-facing flows NEVER break on WhatsApp problems — checkout, status
 * updates and OTP flows continue regardless of what either channel does.
 *
 * Channel rules:
 *  • ORDER_PLACED / ORDER_STATUS / OTP → Cloud templates when configured (always
 *    deliverable, no reply window), else the QR device's free text.
 *  • Free-form texts (admin test send, manual sends, edited order lists) → Cloud
 *    free-form works only inside the 24-hour reply window, so the chain falls
 *    back to the QR device automatically and merges the error messages.
 */
import {
  CLOUD_TEMPLATES,
  buildOrderPlacedParams,
  buildOrderStatusParams,
  buildOtpParams,
  cloudConfigured,
  sendCloudTemplate,
  sendCloudText,
} from "./whatsapp-cloud";
import { notifyWithBaileys } from "./whatsapp";
import {
  getForgotPasswordOtpMessage,
  getLoginOtpMessage,
  getOrderPlacedMessage,
  getOrderStatusMessage,
} from "./whatsapp-templates";

export type DispatchResult = {
  ok: boolean;
  channel: "CLOUD" | "BAILEYS" | "NONE";
  error?: string;
};

/* Per-status line inside the dmk_order_status template's {{4}} slot. Callers can
 * override it (e.g. DISPATCHED + delivery OTP). */
const STATUS_EXTRAS: Record<string, string> = {
  PENDING: "We will confirm stock shortly.",
  CONFIRMED: "Our warehouse team has started preparing it.",
  PACKED: "It is packed and ready for dispatch.",
  DISPATCHED: "It is on the way to your store.",
  DELIVERED: "Thank you for your business.",
  CANCELLED: "Any payment made will be refunded within 3-5 working days.",
};

/** Order confirmation — checkout flow. */
export async function dispatchOrderPlaced(
  phone: string,
  v: { customerName: string; invoiceNo: string; totalAmount: number; itemCount: number; help?: string },
): Promise<DispatchResult> {
  if (cloudConfigured()) {
    const r = await sendCloudTemplate(phone, CLOUD_TEMPLATES.ORDER_PLACED, buildOrderPlacedParams({ ...v, help: v.help || "" }));
    if (r.ok) return { ok: true, channel: "CLOUD" };
    console.warn(`[WA-DISPATCH] order-placed template failed → QR fallback: ${r.error}`);
  }
  const note = await notifyWithBaileys(phone, getOrderPlacedMessage({
    customerName: v.customerName,
    orderId: v.invoiceNo,
    totalAmount: v.totalAmount,
    itemCount: v.itemCount,
  }));
  return { ok: note.ok, channel: note.ok ? "BAILEYS" : "NONE", error: note.error };
}

/** Status update — admin confirm / pack / dispatch / deliver / cancel. */
export async function dispatchOrderStatus(
  phone: string,
  v: { customerName: string; invoiceNo: string; status: string; extra?: string; help?: string },
): Promise<DispatchResult> {
  const status = String(v.status || "").toUpperCase();
  if (cloudConfigured()) {
    const r = await sendCloudTemplate(phone, CLOUD_TEMPLATES.ORDER_STATUS, buildOrderStatusParams({
      customerName: v.customerName,
      invoiceNo: v.invoiceNo,
      status,
      extra: v.extra ?? STATUS_EXTRAS[status] ?? "",
      help: v.help || "",
    }));
    if (r.ok) return { ok: true, channel: "CLOUD" };
    console.warn(`[WA-DISPATCH] order-status template failed → QR fallback: ${r.error}`);
  }
  const note = await notifyWithBaileys(phone, getOrderStatusMessage({
    customerName: v.customerName,
    orderId: v.invoiceNo,
    status,
    trackingNote: v.extra ?? "",
  }));
  return { ok: note.ok, channel: note.ok ? "BAILEYS" : "NONE", error: note.error };
}

/** OTP — forgot-password / passwordless login (AUTHENTICATION template). */
export async function dispatchOtp(
  phone: string,
  v: { code: string; customerName: string; purpose: "RESET" | "LOGIN"; expiryMinutes: number },
): Promise<DispatchResult> {
  if (cloudConfigured()) {
    const r = await sendCloudTemplate(phone, CLOUD_TEMPLATES.OTP, buildOtpParams(v.code));
    if (r.ok) return { ok: true, channel: "CLOUD" };
    console.warn(`[WA-DISPATCH] OTP template failed → QR fallback: ${r.error}`);
  }
  const text = v.purpose === "RESET"
    ? getForgotPasswordOtpMessage({ customerName: v.customerName, otp: v.code, expiryMinutes: v.expiryMinutes })
    : getLoginOtpMessage({ customerName: v.customerName, otp: v.code, expiryMinutes: v.expiryMinutes });
  const note = await notifyWithBaileys(phone, text, { otp: true });
  return { ok: note.ok, channel: note.ok ? "BAILEYS" : "NONE", error: note.error };
}

/** Free-form text (test send, manual admin sends, edited order lists, heads-ups).
 *  Cloud text first (24h window) → QR device → merged, actionable error. */
export async function dispatchCustomText(phone: string, text: string): Promise<DispatchResult> {
  let cloudError: string | undefined;
  if (cloudConfigured()) {
    const r = await sendCloudText(phone, text);
    if (r.ok) return { ok: true, channel: "CLOUD" };
    cloudError = r.error;
    console.warn(`[WA-DISPATCH] cloud free-form failed → QR fallback: ${r.error}`);
  }
  const note = await notifyWithBaileys(phone, text);
  if (note.ok) return { ok: true, channel: "BAILEYS" };
  const qrError = note.error || "QR device not connected";
  return {
    ok: false,
    channel: "NONE",
    error: cloudError ? `Official API: ${cloudError} | QR device: ${qrError}` : qrError,
  };
}
