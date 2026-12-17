/** WhatsApp QR-device channel — the FREE engine behind WA-CRM (Baileys).
 *
 *  How it works (WhatsApp-Web style, no Meta business account, no per-message cost):
 *  1. Admin opens Admin → WhatsApp QR and clicks "Generate QR Code".
 *  2. A Baileys socket connects to WhatsApp over the same websocket protocol the
 *     WhatsApp Web app uses and emits a pairing QR.
 *  3. The admin scans it from their own phone: WhatsApp → Linked Devices → Link a device.
 *  4. The session keys are stored in `whatsapp_auth/` (git-ignored) — the bot stays
 *     paired across restarts/rebuilds until the phone unlinks it, and reconnects
 *     automatically after brief network drops (full re-scan only after a logged-out event).
 *
 *  Anti-ban design (10–20 low-volume messages/day):
 *  • every outgoing text is assembled from randomized natural variations by
 *    src/lib/whatsapp-templates.ts — two consecutive messages are never identical;
 *  • sendWhatsAppMessage() waits a human-like random pause (0.8–2s, OTPs 0.5–1.2s) before sending;
 *  • no attachments/links blasts, no broadcast loops — plain 1:1 texts only.
 *
 *  Delivery policy for automatic flows: Baileys first (free), and when the device is
 *  not connected the legacy gateway chain (notifyCustomer: Meta/WACRM/UltraMsg → SMS →
 *  demo log) takes over — checkout, status updates and OTP flows NEVER break.
 */

import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  type WASocket,
} from "@whiskeysockets/baileys";
import * as Boom from "@hapi/boom";
import QRCode from "qrcode";
import pino from "pino";
import path from "path";
import fs from "fs";
import { logWaMessage, notifyCustomer, type NotifyResult } from "./whatsapp-gateway";

export type WhatsAppConnectionStatus = "disconnected" | "connecting" | "qr" | "connected";

const AUTH_DIR = path.join(process.cwd(), "whatsapp_auth");

/** Silent logger — Baileys' internal traffic must never spam server.log. */
const waLogger = pino({ level: "silent" });

type WaRuntime = {
  sock: WASocket | null;
  status: WhatsAppConnectionStatus;
  qrDataUrl: string | null;
  phoneNumber: string;
  /** re-entrancy guard for connectWhatsApp() */
  connecting: boolean;
  /** true while a deliberate admin disconnect — suppresses auto-reconnect */
  manualDisconnect: boolean;
  lastConnectedAt: number | null;
};

/** globalThis singleton — survives Next.js dev hot-reloads and route re-imports. */
const g = globalThis as unknown as { __waRuntime?: WaRuntime };
const rt: WaRuntime =
  g.__waRuntime ??
  (g.__waRuntime = {
    sock: null,
    status: "disconnected",
    qrDataUrl: null,
    phoneNumber: "",
    connecting: false,
    manualDisconnect: false,
    lastConnectedAt: null,
  });

function rmAuthDir() {
  try {
    fs.rmSync(AUTH_DIR, { recursive: true, force: true });
  } catch (e) {
    console.warn("[WA-QR] failed to clear whatsapp_auth:", e instanceof Error ? e.message : e);
  }
}

function authDirExists(): boolean {
  try {
    return fs.existsSync(AUTH_DIR) && fs.readdirSync(AUTH_DIR).length > 0;
  } catch {
    return false;
  }
}

/** "+91 98765 43210:12@s.whatsapp.net"-ish → "9876543210" */
function extractPhone(userJid: string | undefined | null): string {
  if (!userJid) return "";
  const digits = userJid.split("@")[0].split(":")[0].replace(/\D/g, "");
  return digits.length > 10 && digits.startsWith("91") ? digits.slice(-10) : digits;
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function startSocket(): Promise<void> {
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined as unknown as [number, number, number] }));

  const sock = makeWASocket({
    version,
    auth: state,
    logger: waLogger,
    printQRInTerminal: false,
    syncFullHistory: false,
    markOnlineOnConnect: false,
    generateHighQualityLinkPreview: false,
    browser: ["DMK Mart CRM", "Chrome", "1.0.0"],
  });
  rt.sock = sock;
  rt.status = "connecting";

  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("connection.update", async (u) => {
    try {
      const { connection, lastDisconnect, qr } = u;

      if (qr) {
        // Fresh pairing QR — rendered as a base64 data URL straight into the admin page.
        rt.qrDataUrl = await QRCode.toDataURL(qr, { margin: 1, width: 320 });
        rt.status = "qr";
        console.log("[WA-QR] new pairing QR generated — scan it from WhatsApp → Linked Devices");
      }

      if (connection === "connecting") {
        rt.status = "connecting";
      }

      if (connection === "open") {
        rt.status = "connected";
        rt.qrDataUrl = null;
        rt.phoneNumber = extractPhone(sock.user?.id);
        rt.lastConnectedAt = Date.now();
        console.log(`[WA-QR] connected as +91${rt.phoneNumber} — free QR channel is live`);
      }

      if (connection === "close") {
        const statusCode = (lastDisconnect?.error as Boom.Boom)?.output?.statusCode;
        rt.sock = null;

        if (statusCode === DisconnectReason.loggedOut) {
          // Phone unlinked the device — stale keys are useless, wipe for a fresh QR next time.
          rmAuthDir();
          rt.status = "disconnected";
          rt.qrDataUrl = null;
          rt.phoneNumber = "";
          rt.connecting = false;
          console.warn("[WA-QR] logged out from the phone — whatsapp_auth cleared, re-scan required");
          return;
        }

        if (rt.manualDisconnect) {
          rt.manualDisconnect = false;
          rt.status = "disconnected";
          rt.connecting = false;
          return;
        }

        // Temporary drop (restart required / connection closed / timed out / multi-device) —
        // Baileys 6 handles most internally; back off a few seconds and re-arm a socket.
        rt.status = "connecting";
        rt.connecting = true;
        console.warn(`[WA-QR] connection closed (code ${statusCode}) — auto-reconnecting in 5s`);
        await sleep(5000);
        rt.connecting = false;
        await startSocket().catch((e) => {
          rt.status = "disconnected";
          rt.connecting = false;
          console.error("[WA-QR] auto-reconnect failed:", e instanceof Error ? e.message : e);
        });
      }
    } catch (e) {
      console.error("[WA-QR] connection.update handler error:", e instanceof Error ? e.message : e);
    }
  });
}

/* ── Public API ────────────────────────────────────────────────────────────── */

export function getWhatsAppStatus(): {
  status: WhatsAppConnectionStatus;
  qrDataUrl: string | null;
  phoneNumber: string;
  hasSavedSession: boolean;
  lastConnectedAt: number | null;
} {
  return {
    status: rt.status,
    qrDataUrl: rt.qrDataUrl,
    phoneNumber: rt.phoneNumber,
    hasSavedSession: authDirExists(),
    lastConnectedAt: rt.lastConnectedAt,
  };
}

/** Start (or resume) the Baileys session. Idempotent — safe to call repeatedly. */
export async function connectWhatsApp(): Promise<ReturnType<typeof getWhatsAppStatus>> {
  if (rt.status === "connected") return getWhatsAppStatus();
  if (rt.connecting) return getWhatsAppStatus();
  rt.connecting = true;
  rt.manualDisconnect = false;
  try {
    await startSocket();
  } catch (e) {
    rt.status = "disconnected";
    console.error("[WA-QR] connect failed:", e instanceof Error ? e.message : e);
  } finally {
    rt.connecting = false;
  }
  return getWhatsAppStatus();
}

/** Disconnect the linked device WITHOUT deleting the saved session —
 *  a later connectWhatsApp() resumes it without a new QR scan. */
export async function disconnectWhatsApp(): Promise<ReturnType<typeof getWhatsAppStatus>> {
  rt.manualDisconnect = true;
  try {
    rt.sock?.end(new Error("manual disconnect from admin panel"));
  } catch {
    /* socket may already be dead */
  }
  rt.sock = null;
  rt.status = "disconnected";
  rt.qrDataUrl = null;
  return getWhatsAppStatus();
}

/** Strip non-digits; a bare 10-digit Indian mobile gets 91 prepended → JID. */
function toJid(phone: string): string {
  let digits = String(phone || "").replace(/\D/g, "");
  if (digits.length === 10 && /^[6-9]/.test(digits)) digits = `91${digits}`;
  return `${digits}@s.whatsapp.net`;
}

/**
 * Send one WhatsApp text through the linked QR device.
 *  - throws when the device is not connected (callers wrap in try/catch and fall back);
 *  - random 0.8–2s human-like pause before sending (0.5–1.2s for OTP codes);
 *  - every send is mirrored into the WA-CRM inbox (WaMessage).
 */
export async function sendWhatsAppMessage(
  phone: string,
  text: string,
  opts?: { otp?: boolean },
): Promise<{ ok: true; messageId: string; to: string }> {
  if (rt.status !== "connected" || !rt.sock) {
    throw new Error("WhatsApp device is not connected — open Admin → WhatsApp QR and scan the code");
  }
  const to = toJid(phone);
  if (!to.startsWith("91") && !to.includes("status")) {
    throw new Error(`Invalid WhatsApp number: ${phone}`);
  }
  // Human pacing — keeps the daily trickle looking like a person, not a bot.
  const [min, max] = opts?.otp ? [500, 1200] : [800, 2000];
  await sleep(Math.floor(min + Math.random() * (max - min)));

  const res = await rt.sock.sendMessage(to, { text });
  const messageId = res?.key?.id || "";

  void logWaMessage({
    phone: to.replace("@s.whatsapp.net", ""),
    body: text,
    kind: "auto",
    status: "SENT",
    provider: "BAILEYS",
    waMessageId: messageId,
  });
  return { ok: true, messageId, to };
}

/**
 * The entry point used by ALL automatic flows (order placed / status / OTP).
 * Baileys QR device first (free) → on ANY failure the legacy chain
 * (Meta/WACRM/UltraMsg gateway → SMS → demo log) fires, so checkout and OTPs never break.
 * NEVER throws — always resolves with a result the caller can inspect (or ignore).
 */
export async function notifyWithBaileys(
  phone: string,
  text: string,
  opts?: { otp?: boolean; useOtpTemplate?: boolean; templateKey?: "wa_order_template" | "wa_status_template"; params?: string[] },
): Promise<NotifyResult> {
  try {
    await sendWhatsAppMessage(phone, text, { otp: opts?.otp });
    return { ok: true, demo: false, channel: "WHATSAPP", provider: "BAILEYS" };
  } catch (e) {
    const reason = e instanceof Error ? e.message : "Baileys send failed";
    console.warn(`[WA-QR] falling back to gateway chain: ${reason}`);
  }
  try {
    return await notifyCustomer(phone, text, { useOtpTemplate: opts?.useOtpTemplate, templateKey: opts?.templateKey, params: opts?.params });
  } catch (e) {
    console.warn("[WA-QR] gateway fallback also failed:", e instanceof Error ? e.message : e);
    return { ok: false, demo: true, channel: "DEMO", provider: "OFF", error: e instanceof Error ? e.message : "notify failed" };
  }
}
