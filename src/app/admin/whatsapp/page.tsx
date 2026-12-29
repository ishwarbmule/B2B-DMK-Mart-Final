"use client";

/**
 * /admin/whatsapp — WhatsApp Gateway connection (WhatsGateway, separate pm2 app).
 *
 * The WhatsApp link lives in the WhatsGateway app on this server (127.0.0.1:3001,
 * nothing public). THIS page does the QR linking exactly like the old QR device:
 * press "Start session" → the QR appears here → scan it with the business phone
 * (WhatsApp → Settings → Linked devices) → badge turns green.
 * It also keeps the test-send form and can logout the session.
 *
 * Once connected, all 4 automatic flows (order placed / status change / forgot-
 * password OTP / login OTP) send through the gateway with anti-ban message
 * variation, and the manual sends in Orders / Customers go through it too.
 *
 * While NOT connected the page polls GET /api/admin/whatsapp every 3 seconds;
 * polling stops as soon as the session reports connected.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  QrCode, RefreshCcw, ShieldCheck, Smartphone, Unplug, ArrowLeft,
  SendHorizontal, CheckCircle2, CircleDashed, ExternalLink, Power,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type WaStatus = {
  ok?: boolean;
  status: "disconnected" | "connecting" | "qr" | "connected";
  qrDataUrl: string | null;
  phoneNumber: string;
  hasSavedSession: boolean;
  lastConnectedAt: number | null;
  gateway?: {
    configured: boolean;
    url: string;
    sessionName: string;
    sessionStatus: string;
    error?: string;
  };
  cloud?: { configured: boolean; phoneNumberIdMasked: string; graphVersion: string };
};

const STATUS_META: Record<WaStatus["status"], { label: string; className: string; dot: string }> = {
  disconnected: { label: "Disconnected", className: "bg-red-50 text-red-700 border-red-200", dot: "bg-red-500" },
  connecting: { label: "Connecting…", className: "bg-amber-50 text-amber-700 border-amber-200", dot: "bg-amber-500 animate-pulse" },
  qr: { label: "QR ready — scan it", className: "bg-blue-50 text-blue-700 border-blue-200", dot: "bg-blue-500 animate-pulse" },
  connected: { label: "Connected", className: "bg-emerald-50 text-emerald-700 border-emerald-200", dot: "bg-emerald-500" },
};

export default function WhatsAppGatewayPage() {
  const [token, setToken] = useState<string | null>(null);
  const [checkedAuth, setCheckedAuth] = useState(false);
  const [status, setStatus] = useState<WaStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [testPhone, setTestPhone] = useState("");
  const [testMessage, setTestMessage] = useState("");
  const [sending, setSending] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    const t = localStorage.getItem("dmk-admin-token");
    setToken(t);
    setCheckedAuth(true);
  }, []);

  const refresh = useCallback(async () => {
    if (!token) return;
    try {
      const res = await fetch("/api/admin/whatsapp", { headers: { authorization: `Bearer ${token}` }, cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) { toast.error("Session expired — sign in again at /admin"); return; }
      if (res.ok) setStatus(data);
    } catch {
      /* transient network error — the next poll retries */
    }
  }, [token]);

  // Poll every 3s while NOT connected; stop polling once connected.
  useEffect(() => {
    if (!token) return;
    refresh();
    if (status?.status === "connected") {
      if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
      return;
    }
    pollRef.current = setInterval(refresh, 3000);
    return () => { if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; } };
  }, [token, status?.status, refresh]);

  const act = async (action: "connect" | "disconnect") => {
    if (!token) return;
    setBusy(true);
    try {
      const res = await fetch("/api/admin/whatsapp", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
      setStatus(data);
      if (action === "connect") toast.success("Start signal sent to the gateway — check the session status");
      if (action === "disconnect") toast.info("Logout sent to the gateway — re-scan in its dashboard to link again");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusy(false);
    }
  };

  const sendTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    if (!testPhone.trim() || !testMessage.trim()) return toast.error("Enter a phone number and a message");
    setSending(true);
    try {
      const res = await fetch("/api/admin/whatsapp/send", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ phone: testPhone.trim(), message: testMessage.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
      toast.success(`Test message delivered to +${data.to}`);
      setTestMessage("");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Send failed");
    } finally {
      setSending(false);
    }
  };

  if (!checkedAuth) {
    return <div className="flex min-h-screen items-center justify-center bg-gray-50 text-sm text-gray-500">Checking session…</div>;
  }

  if (!token) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
        <Card className="w-full max-w-sm text-center">
          <CardHeader>
            <CardTitle className="flex items-center justify-center gap-2"><QrCode className="h-5 w-5" /> WhatsApp Gateway</CardTitle>
            <CardDescription>Sign in to the admin portal first.</CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild className="w-full">
              <Link href="/admin"><ArrowLeft className="h-4 w-4" /> Go to Admin sign-in</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const s: WaStatus = status ?? {
    status: "disconnected",
    qrDataUrl: null,
    phoneNumber: "",
    hasSavedSession: false,
    lastConnectedAt: null,
    gateway: { configured: false, url: "", sessionName: "dmkmart", sessionStatus: "" },
  };
  // While a QR is on screen the badge shows the QR state, not "Disconnected".
  const meta = STATUS_META[s.qrDataUrl ? "qr" : s.status];
  const connected = s.status === "connected";
  const gw = s.gateway ?? { configured: false, url: "", sessionName: "dmkmart", sessionStatus: "" };
  const cloud = s.cloud;
  const gwUrlIsInternal = /^(https?:\/\/)?(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(gw.url || "");

  return (
    <div className="min-h-screen bg-gray-50">
      {/* top bar — mirrors the admin portal header */}
      <div className="sticky top-0 z-40 flex h-14 items-center justify-between border-b border-black bg-black px-4">
        <div className="flex items-center gap-2">
          <QrCode className="h-5 w-5 text-green-400" />
          <p className="text-[14px] font-semibold text-white">DMK Mart <span className="text-yellow-400">WhatsApp Gateway</span></p>
        </div>
        <Button asChild size="sm" variant="outline" className="border-gray-700 bg-transparent text-gray-300 hover:bg-gray-900 hover:text-white">
          <Link href="/admin"><ArrowLeft className="h-4 w-4" /> Admin panel</Link>
        </Button>
      </div>

      <main className="mx-auto max-w-3xl space-y-6 px-4 py-8">
        {/* connection card */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-3">
              <div>
                <CardTitle className="flex items-center gap-2"><Smartphone className="h-5 w-5" /> WhatsApp Gateway</CardTitle>
                <CardDescription>
                  Press <b>Start session</b>, scan the QR here with the business number — every automatic message then goes out through it.
                </CardDescription>
              </div>
              <Badge variant="outline" className={`gap-1.5 ${meta.className}`}>
                <span className={`h-2 w-2 rounded-full ${meta.dot}`} /> {meta.label}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Official Meta Cloud API status — optional higher-priority channel */}
            {cloud && (
              <div className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs ${cloud.configured ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-gray-200 bg-gray-50 text-gray-600"}`}>
                {cloud.configured ? (
                  <>
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                    <span>
                      <b>Official Meta Cloud API active</b> (phone ID {cloud.phoneNumberIdMasked || "set"}, Graph {cloud.graphVersion}) — order placed / status / OTP flows go out through Meta automatically. Everything else falls back to the gateway.
                    </span>
                  </>
                ) : (
                  <>
                    <CircleDashed className="h-4 w-4 shrink-0 text-gray-400" />
                    <span>
                      Official Meta Cloud API <b>not configured</b> — everything uses the WhatsApp Gateway below.
                    </span>
                  </>
                )}
              </div>
            )}

            {!gw.configured && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
                <p className="font-semibold">WhatsApp Gateway is not configured on this server yet.</p>
                <p className="mt-1 leading-relaxed">
                  Add <b>WHATSAPP_GATEWAY_URL</b> and <b>WHATSAPP_GATEWAY_API_KEY</b> to the Hostinger env, then restart the app.
                  Full steps: docs/whatsgateway-setup.md — install the gateway, create the <b>{gw.sessionName}</b> session, scan the QR, generate the API key.
                </p>
              </div>
            )}

            {gw.configured && gw.error && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
                <p className="font-semibold">Gateway problem</p>
                <p className="mt-1 leading-relaxed">{gw.error}</p>
              </div>
            )}

            {connected ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
                <div className="flex items-center gap-2 text-sm font-medium text-emerald-800">
                  <CheckCircle2 className="h-4 w-4" />
                  Session <span className="font-mono">{gw.sessionName}</span> is live on the gateway
                </div>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={refresh} disabled={busy}><RefreshCcw className="h-4 w-4" /> Refresh</Button>
                  <Button size="sm" variant="destructive" onClick={() => act("disconnect")} disabled={busy}><Unplug className="h-4 w-4" /> Logout session</Button>
                </div>
              </div>
            ) : gw.configured ? (
              <div className="space-y-3">
                {s.qrDataUrl ? (
                  <div className="flex flex-col items-center gap-3 rounded-xl border border-blue-300 bg-blue-50/70 px-4 py-5">
                    <p className="text-sm font-semibold text-blue-900">Scan this QR with the business WhatsApp</p>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={s.qrDataUrl}
                      alt="WhatsApp linking QR — refreshes automatically"
                      className="h-64 w-64 rounded-lg border-4 border-white bg-white shadow-sm"
                    />
                    <p className="text-xs leading-relaxed text-blue-900">
                      On the business phone: <b>WhatsApp → Settings → Linked devices → Link a device</b> — point the camera here.
                      The QR refreshes by itself every few seconds; if it expires, press <b>Refresh</b>.
                    </p>
                  </div>
                ) : (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-900">
                    Press <b>Start session</b> — the linking QR appears right here in 5–15 seconds.
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-3">
                  {gw.url && !gwUrlIsInternal && (
                    <Button asChild className="bg-emerald-600 text-white hover:bg-emerald-700">
                      <a href={gw.url} target="_blank" rel="noreferrer"><ExternalLink className="h-4 w-4" /> Open WhatsApp Gateway dashboard</a>
                    </Button>
                  )}
                  <Button variant="outline" onClick={() => act("connect")} disabled={busy}>
                    <Power className="h-4 w-4" /> {busy ? "Working…" : "Start session"}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={refresh} disabled={busy}><RefreshCcw className="h-4 w-4" /> Refresh</Button>
                </div>
                {gwUrlIsInternal && (
                  <p className="text-xs text-gray-500">
                    The gateway itself runs privately inside this server (no public URL). Its extra tools —
                    chat inbox, broadcasts, auto-replies — can be reached once via an SSH tunnel (see docs/whatsgateway-setup.md).
                  </p>
                )}
              </div>
            ) : null}

            <div className="rounded-xl border border-gray-200 bg-gray-50 px-4 py-3 text-xs leading-relaxed text-gray-600">
              <p className="flex items-center gap-1.5 font-semibold text-gray-700"><ShieldCheck className="h-3.5 w-3.5" /> Ban-risk protection built in</p>
              <p className="mt-1">
                Every automatic message is assembled from randomized natural greetings / phrasings / closings and is sent after a
                human-like pause (0.8–2 s; OTPs 0.5–1.2 s) — two consecutive messages are never identical. The gateway adds its own
                antispam and batching for campaigns. Keep bulk sends to opted-in B2B customers only.
              </p>
            </div>
          </CardContent>
        </Card>

        {/* test send card */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><SendHorizontal className="h-5 w-5" /> Send test message</CardTitle>
            <CardDescription>Prove the connection end-to-end — the message arrives from the gateway number.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={sendTest} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-[200px_1fr]">
                <Input
                  value={testPhone}
                  onChange={(e) => setTestPhone(e.target.value)}
                  placeholder="98765 43210 or +91 98765 43210"
                  inputMode="tel"
                />
                <Input
                  value={testMessage}
                  onChange={(e) => setTestMessage(e.target.value)}
                  placeholder="Message text — e.g. Hello from DMK Mart!"
                />
              </div>
              <Button type="submit" disabled={!connected || sending || busy}>
                {sending ? "Sending…" : "Send test message"}
              </Button>
              {!connected && <p className="text-xs text-gray-500">Connect the gateway session first — the test send unlocks automatically.</p>}
            </form>
          </CardContent>
        </Card>

        {/* wired flows */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Automatic flows using this gateway</CardTitle>
            <CardDescription>All four fire with anti-ban variation and never block the customer flow.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2 text-sm sm:grid-cols-2">
            {[
              ["Order placed", "checkout confirmation with order id, amount and item count"],
              ["Order status change", "confirmed / packed / dispatched / delivered / cancelled updates"],
              ["Forgot password", "password reset OTP with a do-not-share security note"],
              ["Passwordless login (ERP customers)", "one-time login OTP"],
            ].map(([title, sub]) => (
              <div key={title} className="flex items-start gap-2 rounded-xl border border-gray-200 px-3 py-2.5">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                <div>
                  <p className="font-medium text-gray-800">{title}</p>
                  <p className="text-xs text-gray-500">{sub}</p>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
