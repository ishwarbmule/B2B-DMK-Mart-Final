/** WhatsApp QR-device channel — DMK Mart's free WhatsApp engine (Baileys).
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
 *  SEND-READINESS GATE (fixes the post-pairing "Bad Request" storm):
 *  Baileys buffers ALL events until WhatsApp finishes the offline-notification
 *  batch (connection.update → receivedPendingNotifications: true). On a FRESH
 *  pairing the app-state key doesn't exist yet, so events stay buffered and
 *  every sendMessage during that window is rejected with a bare "Bad Request" —
 *  the bigger the chat history, the longer the window (busy wholesale phones:
 *  1–3+ minutes). sendWhatsAppMessage() therefore WAITS for the sync-complete
 *  signal (up to 12s) and fails fast with a clear "still syncing" message
 *  instead of burning attempts against a server that is guaranteed to say no.
 *  A 60s fallback unblocks sends if the signal never arrives (rare).
 *
 *  Delivery policy for automatic flows: the free Baileys QR device only — when the
 *  device is not connected the event is logged and the flow continues (checkout,
 *  status updates and OTP flows NEVER break). The paid WA-CRM gateway chain was
 *  removed by design.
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

export type WhatsAppConnectionStatus = "disconnected" | "connecting" | "qr" | "connected";

/** Result contract for automatic flows — Baileys QR device only (WA-CRM gateway removed). */
export type NotifyResult = {
  ok: boolean;
  demo: boolean;
  channel: "WHATSAPP" | "DEMO";
  provider: "BAILEYS" | "OFF";
  error?: string;
};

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
  /** true once WhatsApp finished the offline-notification batch (app-state sync) —
   *  the ONLY state in which the server reliably accepts sendMessage calls. */
  syncReady: boolean;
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
    syncReady: false,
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

/* ── 502/504 defence ────────────────────────────────────────────────────────
 *  The websocket can be HALF-OPEN (network dropped without a close frame) while
 *  rt.status still says "connected". Any await on such a socket hangs forever —
 *  the HTTP route then outlives the Hostinger proxy (60s) and the admin gets a
 *  bare 502/504 instead of an answer. Every socket await below carries a hard
 *  deadline, and a stalled socket is force-reset so the close handler re-arms a
 *  fresh connection. */

const SEND_DEADLINE_MS = 15_000;
const LOOKUP_DEADLINE_MS = 8_000;
/** Max time sendWhatsAppMessage waits for the post-pairing chat-history sync
 *  before failing fast with a clear "still syncing" message. */
const SYNC_WAIT_MS = 12_000;

async function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, rej) => {
        timer = setTimeout(
          () => rej(new Error(`[WA-DEADLINE] ${label} — no response within ${Math.round(ms / 1000)}s`)),
          ms,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** True when the underlying WebSocket is genuinely open. A missing ws accessor
 *  (Baileys internals changed) is treated as open — never blocks a send. */
function wsOpen(sock: WASocket | null): boolean {
  if (!sock) return false;
  const ws = (sock as unknown as { ws?: { isOpen?: boolean } }).ws;
  return ws ? ws.isOpen !== false : true;
}

/** Wait until the device earned send-readiness (sync-complete signal) — or the
 *  deadline. Returns false if the socket was replaced mid-wait or sync never
 *  completed: in both cases a send attempt would be a guaranteed Bad Request. */
async function waitForSyncReady(sock: WASocket, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (rt.syncReady && rt.sock === sock) return true;
    if (rt.sock !== sock) return false; // socket replaced by the reconnect handler
    await sleep(400);
  }
  return rt.syncReady && rt.sock === sock;
}

/** Force-reset a half-open socket — the connection.update close handler
 *  backstops it with the 5s auto-reconnect. */
function resetStaleSocket(sock: WASocket, why: string): void {
  console.warn(`[WA-QR] resetting stale socket — ${why}`);
  try {
    sock.end(new Error(`stale socket reset: ${why}`));
  } catch {
    /* already dead — the close handler will re-arm a fresh socket */
  }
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
  rt.syncReady = false; // every fresh socket must re-earn send-readiness

  // Safety valve — if the offline-notification batch never arrives (rare server
  // quirk), unblock sends after 60s instead of blocking them forever. Until then
  // the sync gate below keeps Bad-Request-prone sends from even being attempted.
  const thisSocket = sock;
  setTimeout(() => {
    if (rt.sock === thisSocket && !rt.syncReady) {
      rt.syncReady = true;
      console.warn("[WA-QR] sync-ready fallback fired after 60s — sends unblocked without the sync signal");
    }
  }, 60_000);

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
        console.log(`[WA-QR] connected as +91${rt.phoneNumber} — waiting for chat-history sync before accepting sends`);
      }

      // THE readiness signal — Baileys emits this when WhatsApp finished the
      // offline-notification batch (all offline messages/notifications handled).
      // Before this point on a fresh pairing, sendMessage calls are rejected
      // with "Bad Request" (events are still buffered while app-state syncs).
      if (u.receivedPendingNotifications === true) {
        if (rt.sock === sock && !rt.syncReady) {
          rt.syncReady = true;
          console.log("[WA-QR] chat-history sync complete — device is now fully ready to send");
        }
      }

      if (connection === "close") {
        const statusCode = (lastDisconnect?.error as Boom.Boom)?.output?.statusCode;
        rt.sock = null;
        rt.syncReady = false;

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
  /** connected but chat-history sync not finished yet — sends would Bad-Request */
  syncing: boolean;
} {
  return {
    status: rt.status,
    qrDataUrl: rt.qrDataUrl,
    phoneNumber: rt.phoneNumber,
    hasSavedSession: authDirExists(),
    lastConnectedAt: rt.lastConnectedAt,
    syncing: rt.status === "connected" && !rt.syncReady,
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

/** Normalize an Indian mobile number to the 91XXXXXXXXXX form Baileys needs.
 *  Accepts +91 98765 43210 / 91-9876543210 / 09876543210 (trunk 0) / 9876543210.
 *  Returns null when the input cannot be a valid Indian WhatsApp number. */
export function normalizeIndianPhone(phone: string): string | null {
  let d = String(phone || "").replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("91") && /^[6-9]/.test(d.slice(2))) return d;
  if (d.length === 11 && d.startsWith("0")) d = d.slice(1); // trunk-style 0-prefixed
  if (d.length === 10 && /^[6-9]/.test(d)) return `91${d}`;
  return null;
}

function toJid(phone: string): string | null {
  const n = normalizeIndianPhone(phone);
  return n ? `${n}@s.whatsapp.net` : null;
}

/** Translate Baileys' terse errors into something the admin can act on. */
function friendlySendError(raw: string, jid: string): string {
  if (/bad request/i.test(raw)) {
    return `WhatsApp rejected the send to ${jid} (Bad Request) — the number may not be on WhatsApp, or the device was just re-linked and is still syncing; wait ~60s and retry`;
  }
  if (/not on whatsapp|not registered/i.test(raw)) return `${jid.replace(/@s\.whatsapp\.net$/, "")} is not on WhatsApp`;
  if (/closed|timed ?out|stream/i.test(raw)) return `WhatsApp connection dropped mid-send (${raw}) — retry in a few seconds`;
  return raw.slice(0, 200);
}

/**
 * Send one WhatsApp text through the linked QR device.
 *  - throws when the device is not connected (callers wrap in try/catch and fall back);
 *  - random 0.8–2s human-like pause before sending (0.5–1.2s for OTP codes);
 *  - sends are logged server-side (console) — the WA-CRM inbox mirror was removed.
 */
export async function sendWhatsAppMessage(
  phone: string,
  text: string,
  opts?: { otp?: boolean },
): Promise<{ ok: true; messageId: string; to: string }> {
  if (rt.status !== "connected" || !rt.sock) {
    throw new Error("WhatsApp device is not connected — open Admin → WhatsApp QR and scan the code");
  }
  // One reference for the whole send — the close handler may null rt.sock mid-flight.
  const sock = rt.sock;
  // Half-open guard: status says connected but the pipe is already dead.
  if (!wsOpen(sock)) {
    resetStaleSocket(sock, "websocket is closed but status still says connected");
    rt.status = "connecting";
    throw new Error("WhatsApp connection went stale — the device is auto-reconnecting; try again in ~15 seconds");
  }

  // SEND-READINESS GATE — right after linking, WhatsApp is still syncing chat
  // history (Baileys buffers events until the offline-notification batch lands).
  // Sends inside that window are exactly what produces the bare "Bad Request".
  // Wait briefly for the sync-complete signal; if it doesn't arrive, fail fast
  // with an actionable message instead of a cryptic WhatsApp rejection.
  if (!rt.syncReady) {
    const ready = await waitForSyncReady(sock, SYNC_WAIT_MS);
    if (!ready) {
      throw new Error(
        "WhatsApp is still syncing chat history after linking — it rejects every send during this window (Bad Request). Keep the device connected, wait ~1 minute, then send the test again.",
      );
    }
  }

  const jid = toJid(phone);
  if (!jid) {
    throw new Error(
      `Invalid WhatsApp number "${phone}" — enter a 10-digit Indian mobile (98765 43210) or full +91 format`,
    );
  }

  // Human pacing — keeps the daily trickle looking like a person, not a bot.
  const [min, max] = opts?.otp ? [500, 1200] : [800, 2000];
  await sleep(Math.floor(min + Math.random() * (max - min)));

  // Right after pairing, WhatsApp is still syncing app state — sending inside that
  // window is exactly what produces the cryptic "Bad Request". The sync gate above
  // is the strong guarantee; this tiny breather keeps the send cadence human.
  if (rt.lastConnectedAt && Date.now() - rt.lastConnectedAt < 4000) {
    await sleep(4000 - (Date.now() - rt.lastConnectedAt));
  }

  // Canonical JID + existence check — turns "number not on WhatsApp" into a clear
  // message instead of WhatsApp's bare "Bad Request" rejection.
  let target = jid;
  try {
    const onWa =
      (await withTimeout(sock.onWhatsApp(jid.replace(/@s\.whatsapp\.net$/, "")), LOOKUP_DEADLINE_MS, "number lookup")) || [];
    const hit = onWa.find((r) => r.exists);
    if (!hit) {
      throw new Error(
        `+${jid.replace(/@s\.whatsapp\.net$/, "")} is not registered on WhatsApp — double-check the number (country code included)`,
      );
    }
    // hit.jid can carry a device suffix ("9198…:12@s.whatsapp.net") — sends to a
    // suffixed JID are another classic Bad Request source. Send to the bare user JID.
    if (hit.jid) {
      const [userPart, domain] = hit.jid.split("@");
      target = `${userPart.split(":")[0]}@${domain || "s.whatsapp.net"}`;
    }
  } catch (e) {
    if (e instanceof Error && /not registered on WhatsApp/.test(e.message)) throw e;
    if (e instanceof Error && e.message.includes("[WA-DEADLINE]")) {
      // Lookup stalled = half-open socket — reset and fail THIS send fast (never hang the route).
      resetStaleSocket(sock, "number lookup stalled");
      rt.status = "connecting";
      throw new Error("WhatsApp stopped responding mid-request (stale connection) — the device is auto-reconnecting; try again in ~15 seconds");
    }
    console.warn("[WA-QR] onWhatsApp lookup failed — sending to canonical JID anyway:", e instanceof Error ? e.message : e);
  }

  let res;
  try {
    res = await withTimeout(sock.sendMessage(target, { text }), SEND_DEADLINE_MS, "message send");
  } catch (e) {
    const raw = e instanceof Error ? e.message : String(e);
    if (raw.includes("[WA-DEADLINE]")) {
      // Socket stalled mid-send — reset + a clear error. Retrying into a dead pipe
      // wastes another 15s and still 502/504s the route.
      resetStaleSocket(sock, "send stalled");
      rt.status = "connecting";
      throw new Error(
        `WhatsApp did not respond within ${SEND_DEADLINE_MS / 1000}s — connection looked stale; the device is auto-reconnecting, try again in ~15 seconds`,
      );
    }
    // WhatsApp keeps rejecting sends with a bare "Bad Request" while the device
    // is still syncing app state right after linking (first ~5 minutes on busy
    // phones) — inside that window treat it as transient and retry once.
    const earlySync = rt.lastConnectedAt != null && Date.now() - rt.lastConnectedAt < 300000;
    const transient =
      /closed|timed ?out|stream|restart|disconnect|precondition/i.test(raw) ||
      (/bad request/i.test(raw) && earlySync);
    if (!transient) {
      console.error(`[WA-QR] send to ${target} failed: ${raw}`);
      throw new Error(friendlySendError(raw, target));
    }
    const retryDelay = /bad request/i.test(raw) ? 6000 : 2500;
    console.warn(`[WA-QR] transient send failure to ${target} (${raw}) — retrying once in ${retryDelay / 1000}s`);
    await sleep(retryDelay);
    try {
      res = await withTimeout(sock.sendMessage(target, { text }), SEND_DEADLINE_MS, "retry send");
    } catch (e2) {
      const raw2 = e2 instanceof Error ? e2.message : String(e2);
      if (raw2.includes("[WA-DEADLINE]")) {
        resetStaleSocket(sock, "retry send stalled");
        rt.status = "connecting";
        throw new Error("WhatsApp stopped responding on the retry — connection is stale; the device is auto-reconnecting, try again in ~15 seconds");
      }
      console.error(`[WA-QR] send to ${target} failed for good: ${raw2}`);
      throw new Error(friendlySendError(raw2, target));
    }
  }

  const messageId = res?.key?.id || "";
  const toDigits = target.replace(/@s\.whatsapp\.net$/, "").split(":")[0];

  console.log(`[WA-QR] message sent to +${toDigits} (id ${messageId || "n/a"})`);
  return { ok: true, messageId, to: toDigits };
}

/**
 * The entry point used by ALL automatic flows (order placed / status / OTP).
 * Single channel: the free Baileys QR device. If the device is not connected or the
 * send fails, this resolves with ok:false — callers never break; the event is logged
 * server-side (the WA-CRM gateway fallback chain was removed by design).
 * NEVER throws — always resolves with a result the caller can inspect (or ignore).
 */
export async function notifyWithBaileys(
  phone: string,
  text: string,
  opts?: { otp?: boolean },
): Promise<NotifyResult> {
  try {
    await sendWhatsAppMessage(phone, text, { otp: opts?.otp });
    return { ok: true, demo: false, channel: "WHATSAPP", provider: "BAILEYS" };
  } catch (e) {
    const reason = e instanceof Error ? e.message : "Baileys send failed";
    console.warn(`[WA-QR] automatic send skipped (${reason}) — flow continues without WhatsApp`);
    return { ok: false, demo: true, channel: "DEMO", provider: "OFF", error: reason };
  }
}
