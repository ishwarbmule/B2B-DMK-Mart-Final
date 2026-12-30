/**
 * whatsapp-dispatch.ts — ONE entry point for every automatic WhatsApp flow.
 *
 * Single channel: the free QR device (Baileys, anti-ban varied text) inside this
 * app — connected from /admin/whatsapp. Customer-facing flows NEVER break on
 * WhatsApp problems — checkout, status updates and OTP flows continue regardless
 * of what the device does.
 *
 * The "CLOUD" channel value stays in the DispatchResult union for logging
 * compatibility with existing callers, but nothing produces it anymore.
 */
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

/** Order confirmation — checkout flow. */
export async function dispatchOrderPlaced(
  phone: string,
  v: { customerName: string; invoiceNo: string; totalAmount: number; itemCount: number; help?: string },
): Promise<DispatchResult> {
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
  const note = await notifyWithBaileys(phone, getOrderStatusMessage({
    customerName: v.customerName,
    orderId: v.invoiceNo,
    status,
    trackingNote: v.extra ?? "",
  }));
  return { ok: note.ok, channel: note.ok ? "BAILEYS" : "NONE", error: note.error };
}

/** OTP — forgot-password / passwordless login. */
export async function dispatchOtp(
  phone: string,
  v: { code: string; customerName: string; purpose: "RESET" | "LOGIN"; expiryMinutes: number },
): Promise<DispatchResult> {
  const text = v.purpose === "RESET"
    ? getForgotPasswordOtpMessage({ customerName: v.customerName, otp: v.code, expiryMinutes: v.expiryMinutes })
    : getLoginOtpMessage({ customerName: v.customerName, otp: v.code, expiryMinutes: v.expiryMinutes });
  const note = await notifyWithBaileys(phone, text, { otp: true });
  return { ok: note.ok, channel: note.ok ? "BAILEYS" : "NONE", error: note.error };
}

/** Free-form text (test send, manual admin sends, edited order lists, heads-ups). */
export async function dispatchCustomText(phone: string, text: string): Promise<DispatchResult> {
  const note = await notifyWithBaileys(phone, text);
  if (note.ok) return { ok: true, channel: "BAILEYS" };
  return {
    ok: false,
    channel: "NONE",
    error: note.error || "WhatsApp device not connected — scan the QR in Admin → WhatsApp",
  };
}
