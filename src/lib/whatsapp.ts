/** WhatsApp channel — DMK Mart's MAIN WhatsApp engine: the WhatsGateway REST API.
 *
 *  HOW IT WORKS (replaces the old in-process Baileys QR device — Baileys no longer
 *  runs inside this Next.js server):
 *  • A separate pm2 app "wa-gateway" (WebotApp WhatsGateway) runs on the SAME VPS on
 *    port 3001, reachable only as http://127.0.0.1:3001 — no subdomain, no nginx
 *    changes, nothing public. It owns the WhatsApp link; the QR scan happens RIGHT
 *    INSIDE /admin/whatsapp (this module fetches the QR from the gateway REST API).
 *  • This module calls its REST API (X-API-Key header) to create/start the session,
 *    read the QR, send texts and check the session health. Public function
 *    signatures match the old QR-device module, so the dispatch chain, trip
 *    campaigns and admin UI needed no logic changes.
 *  • Env (Hostinger .env of THIS app):
 *      WHATSAPP_GATEWAY_URL=http://127.0.0.1:3001
 *      WHATSAPP_GATEWAY_API_KEY=ak_…        (one-time: gateway dashboard via SSH tunnel)
 *      WHATSAPP_GATEWAY_SESSION=dmkmart     (auto-created on the gateway on first start)
 *
 *  Anti-ban design (10–20 low-volume messages/day):
 *  • every outgoing text is assembled from randomized natural variations by
 *    src/lib/whatsapp-templates.ts — two consecutive messages are never identical;
 *  • sendWhatsAppMessage() waits a human-like random pause (0.8–2s, OTPs 0.5–1.2s);
 *  • the gateway adds its own antispam + per-send delays on top for broadcasts.
 *
 *  Delivery policy for automatic flows: when the gateway is not configured/connected
 *  the event is logged and the flow continues (checkout, status updates and OTP flows
 *  NEVER break). ONE hard deadline per HTTP call — a slow gateway can never hang the
 *  HTTP route into the Hostinger proxy (the old 502/504 lesson applied here too).
 */

export type WhatsAppConnectionStatus = "disconnected" | "connecting" | "qr" | "connected";

/** Result contract for automatic flows. The provider label stays "BAILEYS" for
 *  backwards compatibility with existing logs/UI checks. */
export type NotifyResult = {
  ok: boolean;
  demo: boolean;
  channel: "WHATSAPP" | "DEMO";
  provider: "BAILEYS" | "OFF";
  error?: string;
};

/** Everything the admin UI needs — never includes the API key. */
export type WhatsAppStatusInfo = {
  status: WhatsAppConnectionStatus;
  qrDataUrl: string | null;
  phoneNumber: string;
  hasSavedSession: boolean;
  lastConnectedAt: number | null;
  gateway: {
    configured: boolean;
    url: string;
    sessionName: string;
    sessionStatus: string;
    error?: string;
  };
};

const STATUS_DEADLINE_MS = 10_000;
const SEND_DEADLINE_MS = 20_000;

function gwUrl(): string {
  return (process.env.WHATSAPP_GATEWAY_URL || "").trim().replace(/\/+$/, "");
}

function gwKey(): string {
  return (process.env.WHATSAPP_GATEWAY_API_KEY || "").trim();
}

export function gatewayConfigured(): boolean {
  return Boolean(gwUrl() && gwKey());
}

export function gatewaySessionName(): string {
  return (process.env.WHATSAPP_GATEWAY_SESSION || "dmkmart").trim();
}

/** Session row shape returned by GET /api/sessions (subset we use). */
type GwSession = { sessionId?: string; name?: string; status?: string; phoneNumber?: string };

type GwResponse = { ok: boolean; httpStatus: number; data: Record<string, unknown> };

/** One gateway HTTP call with ONE hard deadline — never hangs the route. */
async function gwFetchJson(
  pathname: string,
  init?: RequestInit,
  deadlineMs = STATUS_DEADLINE_MS,
): Promise<GwResponse> {
  const res = await fetch(`${gwUrl()}${pathname}`, {
    ...init,
    headers: { "content-type": "application/json", "x-api-key": gwKey(), ...(init?.headers || {}) },
    signal: AbortSignal.timeout(deadlineMs),
    cache: "no-store",
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, httpStatus: res.status, data };
}

/** Map the gateway's session status string onto our three-state UI status. */
function mapGatewayStatus(raw: string | undefined): WhatsAppConnectionStatus {
  const s = String(raw || "").toUpperCase();
  if (s === "CONNECTED") return "connected";
  if (s === "ZOMBIE" || s === "STARTING" || s === "CONNECTING" || s === "RECONNECTING") return "connecting";
  return "disconnected"; // DISCONNECTED, LOGGED_OUT, PENDING, QR, …
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

/** "+91 98765 43210:12@s.whatsapp.net"-ish → "9876543210" */
function extractPhone(userJid: string | undefined | null): string {
  if (!userJid) return "";
  const digits = userJid.split("@")[0].split(":")[0].replace(/\D/g, "");
  return digits.length > 10 && digits.startsWith("91") ? digits.slice(-10) : digits;
}

/* ── Gateway session helpers ───────────────────────────────────────────────── */

/** Look up our session on the gateway. Never throws. */
async function fetchGwSession(): Promise<{ session: GwSession | null; error?: string }> {
  if (!gatewayConfigured()) return { session: null, error: "not-configured" };
  try {
    const { ok, httpStatus, data } = await gwFetchJson("/api/sessions");
    if (!ok) {
      if (httpStatus === 401 || httpStatus === 403) return { session: null, error: "api-key-rejected" };
      return { session: null, error: String(data.error || data.message || `HTTP ${httpStatus}`).slice(0, 200) };
    }
    const list = Array.isArray(data.data) ? (data.data as GwSession[]) : [];
    const want = gatewaySessionName().toLowerCase();
    const hit =
      list.find(
        (x) =>
          String(x.sessionId || "").toLowerCase() === want ||
          String(x.name || "").toLowerCase() === want,
      ) || null;
    return { session: hit, error: hit ? undefined : "session-missing" };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/timeout|abort/i.test(msg)) {
      return {
        session: null,
        error: `gateway did not answer within ${STATUS_DEADLINE_MS / 1000}s — is the wa-gateway pm2 app running?`,
      };
    }
    return { session: null, error: msg.slice(0, 200) };
  }
}

function gwErrorHint(code: "not-configured" | "api-key-rejected" | "session-missing", raw?: string): string {
  if (code === "not-configured")
    return "WhatsApp Gateway is not configured — add WHATSAPP_GATEWAY_URL and WHATSAPP_GATEWAY_API_KEY to the Hostinger env (see docs/whatsgateway-setup.md)";
  if (code === "api-key-rejected")
    return "the gateway rejected the API key — re-generate it in the gateway dashboard (Profile → API key) and update WHATSAPP_GATEWAY_API_KEY";
  if (code === "session-missing")
    return `session "${gatewaySessionName()}" does not exist on the gateway yet — click "Start session" below and it will be created automatically`;
  return raw || "gateway error";
}

/** Fetch the current QR code of our session from the gateway.
 *  Returns a data:image/png;base64 URL ready for <img>, or null when no QR is
 *  live (already connected / still starting). One 10s deadline, never throws. */
async function fetchGatewayQr(sessionId: string): Promise<string | null> {
  try {
    const { ok, httpStatus, data } = await gwFetchJson(
      `/api/sessions/${encodeURIComponent(sessionId)}/qr`,
      undefined,
      STATUS_DEADLINE_MS,
    );
    if (ok && typeof data.base64 === "string" && data.base64.length > 50) return data.base64;
    if (httpStatus === 400 && data.connected === true) return null; // linked already
    return null; // 404 = "QR not available, session connecting" — poll again
  } catch {
    return null;
  }
}

/** Create the session on the gateway if it does not exist yet (first start).
 *  POST /api/sessions { name, sessionId } — never throws. */
async function createGatewaySession(): Promise<boolean> {
  try {
    const name = gatewaySessionName();
    const { ok } = await gwFetchJson(
      "/api/sessions",
      { method: "POST", body: JSON.stringify({ name, sessionId: name }) },
      SEND_DEADLINE_MS,
    );
    return ok;
  } catch {
    return false;
  }
}

/* ── Public API ────────────────────────────────────────────────────────────── */

/** Current WhatsApp channel status (async — one gateway round-trip, 10s deadline). */
export async function getWhatsAppStatus(): Promise<WhatsAppStatusInfo> {
  const base = {
    qrDataUrl: null,
    phoneNumber: "",
    lastConnectedAt: null,
  };
  if (!gatewayConfigured()) {
    return {
      status: "disconnected",
      ...base,
      hasSavedSession: false,
      gateway: { configured: false, url: gwUrl(), sessionName: gatewaySessionName(), sessionStatus: "" },
    };
  }
  const { session, error } = await fetchGwSession();
  const status = mapGatewayStatus(session?.status);
  // While the session is not yet linked, surface the live QR right here in the
  // admin panel (the gateway rotates it every ~20 s — polling keeps it fresh).
  const qrDataUrl =
    session?.sessionId && status !== "connected"
      ? await fetchGatewayQr(session.sessionId)
      : null;
  return {
    status,
    qrDataUrl,
    phoneNumber: extractPhone(session?.phoneNumber),
    hasSavedSession: Boolean(session),
    gateway: {
      configured: true,
      url: gwUrl(),
      sessionName: gatewaySessionName(),
      sessionStatus: String(session?.status || ""),
      error: error
        ? gwErrorHint(error as "not-configured" | "api-key-rejected" | "session-missing", error === "session-missing" ? undefined : error)
        : undefined,
    },
  };
}

/** "Connect" from the admin panel → create the session if missing, then start it.
 *  The QR then appears directly in /admin/whatsapp (polled from the gateway). */
export async function connectWhatsApp(): Promise<WhatsAppStatusInfo> {
  if (!gatewayConfigured()) return getWhatsAppStatus();
  let { session, error } = await fetchGwSession();
  if (!session && error === "session-missing") {
    await createGatewaySession();
    ({ session } = await fetchGwSession()); // re-read after creation
  }
  if (session?.sessionId && mapGatewayStatus(session.status) !== "connected") {
    try {
      await gwFetchJson(`/api/sessions/${encodeURIComponent(session.sessionId)}/start`, { method: "POST" }, SEND_DEADLINE_MS);
    } catch {
      /* fall through — the status call below reports the real state */
    }
  }
  return getWhatsAppStatus();
}

/** Disconnect = logout the session on the gateway (WhatsApp side unlinks it too). */
export async function disconnectWhatsApp(): Promise<WhatsAppStatusInfo> {
  if (!gatewayConfigured()) return getWhatsAppStatus();
  const { session } = await fetchGwSession();
  if (session?.sessionId) {
    try {
      await gwFetchJson(`/api/sessions/${encodeURIComponent(session.sessionId)}/logout`, { method: "POST" }, SEND_DEADLINE_MS);
    } catch {
      /* the status call below reports the real state */
    }
  }
  return getWhatsAppStatus();
}

/** Normalize an Indian mobile number to the 91XXXXXXXXXX form WhatsApp needs.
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

/** Translate gateway send errors into something the admin can act on. */
function friendlySendError(raw: string): string {
  if (/disconnected or not found|belum connected|session.*(disconnected|not connected)/i.test(raw)) {
    return `WhatsApp session "${gatewaySessionName()}" is not connected — open the gateway dashboard, check the session, and re-scan WhatsApp → Linked Devices if needed`;
  }
  if (/not on whatsapp|not registered/i.test(raw)) return `${raw.slice(0, 200)}`;
  if (/quota|rate.?limit/i.test(raw)) return "gateway rate limit hit — wait a minute and retry (Profile → plan quota in the gateway)";
  if (/timeout|abort/i.test(raw)) {
    return `gateway did not respond within ${SEND_DEADLINE_MS / 1000}s — network hiccup or the wa-gateway pm2 app is down; try again`;
  }
  return raw.slice(0, 250);
}

/**
 * Send one WhatsApp text through the WhatsGateway session.
 *  - throws when the gateway/session is not ready (callers wrap in try/catch and fall back);
 *  - random 0.8–2s human-like pause before sending (0.5–1.2s for OTP codes);
 *  - sends are logged server-side (console).
 */
export async function sendWhatsAppMessage(
  phone: string,
  text: string,
  opts?: { otp?: boolean },
): Promise<{ ok: true; messageId: string; to: string }> {
  if (!gatewayConfigured()) {
    throw new Error(
      "WhatsApp Gateway is not configured — add WHATSAPP_GATEWAY_URL and WHATSAPP_GATEWAY_API_KEY to the Hostinger env (see docs/whatsgateway-setup.md)",
    );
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

  let res: GwResponse;
  try {
    res = await gwFetchJson(
      `/api/messages/${encodeURIComponent(gatewaySessionName())}/${encodeURIComponent(jid)}/send`,
      { method: "POST", body: JSON.stringify({ message: { text } }) },
      SEND_DEADLINE_MS,
    );
  } catch (e) {
    throw new Error(friendlySendError(e instanceof Error ? e.message : String(e)));
  }

  if (!res.ok || res.data.status === false) {
    const raw = String(res.data.error || res.data.message || `HTTP ${res.httpStatus}`);
    if (res.httpStatus === 401 || res.httpStatus === 403) {
      throw new Error(gwErrorHint("api-key-rejected"));
    }
    console.error(`[WA-GW] send to +${jid.split("@")[0]} failed: ${raw}`);
    throw new Error(friendlySendError(raw));
  }

  const toDigits = jid.split("@")[0];
  console.log(`[WA-GW] message sent to +${toDigits} via session "${gatewaySessionName()}"`);
  return { ok: true, messageId: "", to: toDigits };
}

/**
 * The entry point used by ALL automatic flows (order placed / status / OTP).
 * Single channel: the WhatsGateway REST API. If the gateway is not configured or the
 * send fails, this resolves with ok:false — callers never break; the event is logged
 * server-side. NEVER throws — always resolves with a result the caller can inspect.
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
    const reason = e instanceof Error ? e.message : "Gateway send failed";
    console.warn(`[WA-GW] automatic send skipped (${reason}) — flow continues without WhatsApp`);
    return { ok: false, demo: true, channel: "DEMO", provider: "OFF", error: reason };
  }
}
