"use client";

/**
 * /admin/whatsapp — WhatsApp QR device connection (Baileys, WhatsApp-Web style).
 *
 * 1. Click "Generate QR Code" → the server starts a Baileys socket and emits a pairing QR.
 * 2. Scan it from YOUR phone: WhatsApp → Settings → Linked Devices → Link a device.
 * 3. The session keys persist in whatsapp_auth/ (git-ignored) — restarts and rebuilds
 *    keep the pairing; only a phone-side unlink needs a fresh scan.
 * 4. Once connected, all 4 automatic flows (order placed / status change / forgot-password
 *    OTP / login OTP) send free through this device with anti-ban message variation, and
 *    the manual sends in Orders / Customers go through it too.
 *
 * While connecting/QR the page polls GET /api/admin/whatsapp every 3 seconds so the
 * rotated QR stays fresh; polling stops as soon as the device is connected.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  QrCode, RefreshCcw, ShieldCheck, Smartphone, Unplug, ArrowLeft,
  SendHorizontal, ScanLine, CheckCircle2, CircleDashed, KeyRound,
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
  cloud?: { configured: boolean; phoneNumberIdMasked: string; graphVersion: string };
};

const STATUS_META: Record<WaStatus["status"], { label: string; className: string; dot: string }> = {
  disconnected: { label: "Disconnected", className: "bg-red-50 text-red-700 border-red-200", dot: "bg-red-500" },
  connecting: { label: "Connecting…", className: "bg-amber-50 text-amber-700 border-amber-200", dot: "bg-amber-500 animate-pulse" },
  qr: { label: "QR ready — scan it", className: "bg-blue-50 text-blue-700 border-blue-200", dot: "bg-blue-500 animate-pulse" },
  connected: { label: "Connected", className: "bg-emerald-50 text-emerald-700 border-emerald-200", dot: "bg-emerald-500" },
};

export default function WhatsAppQrPage() {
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

  // Poll every 3s while NOT connected; stop polling once connected (spec).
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
      if (action === "connect") toast.success("Starting WhatsApp session — scan the QR with your phone");
      if (action === "disconnect") toast.info("WhatsApp device disconnected");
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
            <CardTitle className="flex items-center justify-center gap-2"><QrCode className="h-5 w-5" /> WhatsApp QR</CardTitle>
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

  const s: WaStatus = status ?? { status: "disconnected", qrDataUrl: null, phoneNumber: "", hasSavedSession: false, lastConnectedAt: null };
  const meta = STATUS_META[s.status];
  const connected = s.status === "connected";
  const cloud = s.cloud;

  return (
    <div className="min-h-screen bg-gray-50">
      {/* top bar — mirrors the admin portal header */}
      <div className="sticky top-0 z-40 flex h-14 items-center justify-between border-b border-black bg-black px-4">
        <div className="flex items-center gap-2">
          <QrCode className="h-5 w-5 text-green-400" />
          <p className="text-[14px] font-semibold text-white">DMK Mart <span className="text-yellow-400">WhatsApp QR</span></p>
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
                <CardTitle className="flex items-center gap-2"><Smartphone className="h-5 w-5" /> Device connection</CardTitle>
                <CardDescription>Link your own WhatsApp number once — every automatic message then goes out free, like WhatsApp Web.</CardDescription>
              </div>
              <Badge variant="outline" className={`gap-1.5 ${meta.className}`}>
                <span className={`h-2 w-2 rounded-full ${meta.dot}`} /> {meta.label}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Official Meta Cloud API status — the primary channel for automatic flows */}
            {cloud && (
              <div className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs ${cloud.configured ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-gray-200 bg-gray-50 text-gray-600"}`}>
                {cloud.configured ? (
                  <>
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                    <span>
                      <b>Official Meta Cloud API active</b> (phone ID {cloud.phoneNumberIdMasked || "set"}, Graph {cloud.graphVersion}) — order placed / status / OTP flows go out through Meta automatically. Free-form test sends still fall back to the QR device below.
                    </span>
                  </>
                ) : (
                  <>
                    <CircleDashed className="h-4 w-4 shrink-0 text-gray-400" />
                    <span>
                      Official Meta Cloud API <b>not configured</b> — everything uses the free QR device below. To switch on the official API, add WHATSAPP_CLOUD_TOKEN + WHATSAPP_CLOUD_PHONE_NUMBER_ID in the Hostinger env (see docs/whatsapp-cloud-setup.md).
                    </span>
                  </>
                )}
              </div>
            )}

            {connected ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
                <div className="flex items-center gap-2 text-sm font-medium text-emerald-800">
                  <CheckCircle2 className="h-4 w-4" />
                  Linked as <span className="font-mono">+91 {s.phoneNumber.slice(0, 5)} {s.phoneNumber.slice(5)}</span>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={refresh} disabled={busy}><RefreshCcw className="h-4 w-4" /> Refresh</Button>
                  <Button size="sm" variant="destructive" onClick={() => act("disconnect")} disabled={busy}><Unplug className="h-4 w-4" /> Disconnect</Button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {s.status === "disconnected" && (
                  <div className="flex flex-col items-start gap-3">
                    <Button onClick={() => act("connect")} disabled={busy} className="bg-emerald-600 text-white hover:bg-emerald-700">
                      <QrCode className="h-4 w-4" /> {busy ? "Starting…" : "Generate QR Code"}
                    </Button>
                    {s.hasSavedSession && (
                      <p className="flex items-center gap-1.5 text-xs text-gray-500">
                        <KeyRound className="h-3.5 w-3.5" /> A previously linked session was found — reconnecting usually restores it without a new scan.
                      </p>
                    )}
                  </div>
                )}

                {(s.status === "connecting" || s.status === "qr") && (
                  <div className="flex flex-col items-center gap-4 rounded-xl border border-blue-200 bg-blue-50/60 px-4 py-6">
                    {s.qrDataUrl ? (
                      <div className="rounded-xl bg-white p-3 shadow-sm">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={s.qrDataUrl} alt="WhatsApp pairing QR — scan from your phone" className="h-[260px] w-[260px]" />
                      </div>
                    ) : (
                      <div className="flex h-[260px] w-[260px] items-center justify-center rounded-xl border border-dashed border-blue-300 text-sm text-blue-600">
                        <span className="flex items-center gap-2"><CircleDashed className="h-4 w-4 animate-spin" /> Preparing QR…</span>
                      </div>
                    )}
                    <div className="text-center text-sm">
                      <p className="flex items-center justify-center gap-1.5 font-medium text-gray-800"><ScanLine className="h-4 w-4" /> Scan with your phone</p>
                      <p className="mt-1 text-xs text-gray-500">Open WhatsApp → Settings → <b>Linked Devices</b> → Link a device. The QR refreshes automatically — keep this page open.</p>
                    </div>
                    <Button size="sm" variant="ghost" onClick={() => act("disconnect")} disabled={busy}><Unplug className="h-4 w-4" /> Cancel</Button>
                  </div>
                )}
              </div>
            )}

            <div className="rounded-xl border border-gray-200 bg-gray-50 px-4 py-3 text-xs leading-relaxed text-gray-600">
              <p className="flex items-center gap-1.5 font-semibold text-gray-700"><ShieldCheck className="h-3.5 w-3.5" /> Ban-risk protection built in</p>
              <p className="mt-1">
                Every automatic message is assembled from randomized natural greetings / phrasings / closings and is sent after a
                human-like pause (0.8–2 s; OTPs 0.5–1.2 s) — two consecutive messages are never identical. Designed for the current
                low volume (10–20 messages/day). Avoid forwarding the same text to many chats manually from this number.
              </p>
            </div>
          </CardContent>
        </Card>

        {/* test send card */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><SendHorizontal className="h-5 w-5" /> Send test message</CardTitle>
            <CardDescription>Prove the connection end-to-end — the message arrives from your linked number.</CardDescription>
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
                  placeholder="Message text — e.g. Hello from DMK Mart WhatsApp QR!"
                />
              </div>
              <Button type="submit" disabled={!connected || sending || busy}>
                {sending ? "Sending…" : "Send test message"}
              </Button>
              {!connected && <p className="text-xs text-gray-500">Connect the device first — the test send unlocks automatically.</p>}
            </form>
          </CardContent>
        </Card>

        {/* wired flows */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Automatic flows using this device</CardTitle>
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
