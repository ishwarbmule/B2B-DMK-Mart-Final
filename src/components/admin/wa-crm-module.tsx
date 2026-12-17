"use client";

/**
 * WA-CRM — the WhatsApp CRM inbox inside the admin panel (header button "WA-CRM").
 *
 * • Connection card: live status of the WhatsApp gateway (Settings → WhatsApp holds
 *   the credentials), webhook URL + verify token for the official Meta Cloud API,
 *   and the list of AUTOMATIC flows already wired (order placed / status change /
 *   forgot-password OTP / OTP login).
 * • Inbox: conversations per customer phone — automatic notifications, manual sends
 *   and inbound customer replies (via the /api/wa/webhook endpoint).
 * • Compose: send a WhatsApp text to any customer; Broadcast: one message to many.
 *
 * With nothing configured everything still works in DEMO mode (messages are logged,
 * OTPs show on screen) so the whole CRM is testable before the owner buys into a
 * gateway.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { CheckCheck, Circle, Radio, Search, Send, Users, Webhook } from "lucide-react";
import { ModuleHeader, StatusBadge } from "./ui-bits";

interface WaStatus {
  enabled: boolean; provider: string; phoneNumberId: string; baseUrl: string;
  hasToken: boolean; otpTemplate: string; orderTemplate: string; statusTemplate: string;
  messageCount: number; unread: number; customersWithPhone: number;
  webhookUrl: string; verifyToken: string;
  autoFlows: { name: string; wired: boolean }[];
}
interface Conversation {
  phone: string; customerId: string | null; name: string; shopName: string;
  city: string; tier: string; status: string; source: string; erpType: string;
  lastBody: string; lastAt: string; lastDirection: string; lastStatus: string;
  unread: number; count: number;
}
interface WaMsg {
  id: string; phone: string; direction: string; body: string; kind: string;
  status: string; provider: string; error: string | null; createdAt: string;
}
interface CustomerRow {
  id: string; name: string; shopName: string; phone: string; city: string;
  tier: string; source: string; erpType: string;
}

const timeAgo = (iso: string): string => {
  const s = Math.max(1, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
};
const maskPhone = (p: string): string => (p.length === 10 ? `+91 ${p.slice(0, 5)} ${p.slice(5)}` : p);

export function WaCrmModule({ token }: { token: string }) {
  const [status, setStatus] = useState<WaStatus | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [q, setQ] = useState("");
  const [activePhone, setActivePhone] = useState<string>("");
  const [thread, setThread] = useState<{ customer: { name: string; shopName: string; phone: string; city: string; tier: string; status: string; source: string; erpType: string } | null; messages: WaMsg[] } | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [broadcastOpen, setBroadcastOpen] = useState(false);
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [broadcastText, setBroadcastText] = useState("");
  const [broadcasting, setBroadcasting] = useState(false);
  const threadRef = useRef<HTMLDivElement>(null);

  const call = useCallback(async (path: string, init?: RequestInit) => {
    const res = await fetch(path, { ...init, headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...(init?.headers || {}) } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }, [token]);

  const loadStatus = useCallback(async () => {
    try { setStatus(await call("/api/admin/wa-crm?view=status")); } catch (e) { toast.error(e instanceof Error ? e.message : "Status failed"); }
  }, [call]);

  const loadConversations = useCallback(async (query = "") => {
    try {
      const d = await call(`/api/admin/wa-crm?view=conversations&q=${encodeURIComponent(query)}`);
      setConversations(d.conversations ?? []);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Inbox failed"); }
  }, [call]);

  const loadThread = useCallback(async (phone: string) => {
    if (!phone) { setThread(null); return; }
    try {
      const d = await call(`/api/admin/wa-crm?view=thread&phone=${phone}`);
      setThread({ customer: d.customer, messages: d.messages ?? [] });
      // opening the thread clears its unread badge
      await call("/api/admin/wa-crm", { method: "POST", body: JSON.stringify({ action: "read", phone }) }).catch(() => undefined);
      setConversations((list) => list.map((c) => (c.phone === phone ? { ...c, unread: 0 } : c)));
      setStatus((s) => (s ? { ...s, unread: Math.max(0, s.unread - (conversations.find((c) => c.phone === phone)?.unread ?? 0)) } : s));
    } catch (e) { toast.error(e instanceof Error ? e.message : "Thread failed"); }
  }, [call, conversations]);

  useEffect(() => { loadStatus(); loadConversations(); }, [loadStatus, loadConversations]);
  useEffect(() => {
    const t = setTimeout(() => loadConversations(q), 300);
    return () => clearTimeout(t);
  }, [q, loadConversations]);
  useEffect(() => { threadRef.current?.scrollTo({ top: threadRef.current.scrollHeight }); }, [thread?.messages.length]);

  const send = async () => {
    if (!draft.trim() || !activePhone) return;
    setSending(true);
    try {
      const d = await call("/api/admin/wa-crm", { method: "POST", body: JSON.stringify({ action: "send", phone: activePhone, text: draft.trim() }) });
      if (d.ok && !d.demo) toast.success("WhatsApp message sent");
      else if (d.ok && d.demo) toast.warning("Demo mode — logged, no WhatsApp gateway configured yet");
      else toast.error(d.error || "Send failed");
      setDraft("");
      await loadThread(activePhone);
      await loadConversations(q);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Send failed"); }
    finally { setSending(false); }
  };

  const openBroadcast = async () => {
    setBroadcastOpen(true);
    try {
      const d = await call("/api/admin/wa-crm?view=customers");
      setCustomers(d.rows ?? []);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Customers failed"); }
  };

  const broadcast = async () => {
    if (!broadcastText.trim() || picked.size === 0) { toast.error("Write a message and pick customers"); return; }
    setBroadcasting(true);
    try {
      const d = await call("/api/admin/wa-crm", { method: "POST", body: JSON.stringify({ action: "broadcast", phones: [...picked], text: broadcastText.trim() }) });
      toast.success(`Broadcast done — ${d.sent} sent${d.demo ? ` (${d.demo} demo)` : ""}${d.failed ? `, ${d.failed} failed` : ""}`);
      setBroadcastOpen(false); setPicked(new Set()); setBroadcastText("");
      await loadConversations(q);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Broadcast failed"); }
    finally { setBroadcasting(false); }
  };

  const regenToken = async () => {
    try {
      const d = await call("/api/admin/wa-crm", { method: "POST", body: JSON.stringify({ action: "regen-verify-token" }) });
      setStatus((s) => (s ? { ...s, verifyToken: d.verifyToken } : s));
      toast.success("New webhook verify token generated");
    } catch (e) { toast.error(e instanceof Error ? e.message : "Token failed"); }
  };

  const live = status?.enabled;
  const providerLabel = status?.provider === "OFF" ? "DEMO (no gateway yet)" : status?.provider === "WACRM" ? "WACRM server" : status?.provider === "META" ? "Meta Cloud API" : status?.provider || "—";

  const threadTitle = useMemo(() => {
    if (!thread?.customer) return activePhone ? maskPhone(activePhone) : "Pick a conversation";
    return thread.customer.name || thread.customer.shopName || maskPhone(activePhone);
  }, [thread, activePhone]);

  return (
    <div className="space-y-4">
      <ModuleHeader title="WA-CRM — WhatsApp Inbox & Automation" sub="Two-way WhatsApp CRM: automatic order/status/OTP messages, manual sends, broadcasts and customer replies — all in one inbox.">
        <button onClick={openBroadcast} className="flex h-9 items-center gap-1.5 rounded-lg bg-black px-3 text-[12px] font-semibold text-white hover:bg-gray-800">
          <Users className="h-4 w-4" /> Broadcast
        </button>
        <button onClick={() => { loadStatus(); loadConversations(q); if (activePhone) loadThread(activePhone); }} className="flex h-9 items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 text-[12px] font-medium text-gray-700 hover:bg-gray-100">
          Refresh
        </button>
      </ModuleHeader>

      {/* connection + automation status */}
      <div className="grid gap-3 lg:grid-cols-3">
        <div className="rounded-xl border border-gray-200 bg-white p-4 lg:col-span-1">
          <div className="flex items-center justify-between">
            <p className="text-[12px] font-semibold text-gray-800">Connection</p>
            <span className={`flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold ${live ? "bg-green-100 text-green-700" : "bg-yellow-100 text-yellow-800"}`}>
              <Radio className="h-3 w-3" /> {live ? "Live" : "Demo mode"}
            </span>
          </div>
          <dl className="mt-2 space-y-1 text-[12px] text-gray-600">
            <div className="flex justify-between"><dt>Gateway</dt><dd className="font-medium text-gray-900">{providerLabel}</dd></div>
            <div className="flex justify-between"><dt>Credentials</dt><dd>{status?.hasToken ? "saved (Settings → WhatsApp)" : "not set"}</dd></div>
            <div className="flex justify-between"><dt>Messages logged</dt><dd className="font-medium text-gray-900">{status?.messageCount ?? 0}</dd></div>
            <div className="flex justify-between"><dt>Unread replies</dt><dd className="font-semibold text-black">{status?.unread ?? 0}</dd></div>
          </dl>
          <p className="mt-2 text-[11px] leading-relaxed text-gray-500">
            Paste the WhatsApp token in <b>Settings → WhatsApp</b>. Everything below already runs automatically once the gateway is live.
          </p>
        </div>

        <div className="rounded-xl border border-gray-200 bg-white p-4 lg:col-span-2">
          <p className="text-[12px] font-semibold text-gray-800">Automatic WhatsApp flows (already wired)</p>
          <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
            {(status?.autoFlows ?? []).map((f) => (
              <li key={f.name} className="flex items-center gap-2 rounded-lg bg-gray-50 px-2.5 py-1.5 text-[12px] text-gray-700">
                <CheckCheck className="h-3.5 w-3.5 text-green-600" /> {f.name}
              </li>
            ))}
          </ul>
          <div className="mt-3 rounded-lg border border-dashed border-gray-300 p-2.5">
            <p className="flex items-center gap-1.5 text-[12px] font-medium text-gray-700"><Webhook className="h-3.5 w-3.5" /> Inbound webhook (Meta Cloud API)</p>
            <p className="mt-1 text-[11px] text-gray-500">Callback URL</p>
            <code className="block break-all rounded bg-gray-900 px-2 py-1 text-[11px] text-green-300">{typeof window !== "undefined" ? window.location.origin : ""}{status?.webhookUrl ?? "/api/wa/webhook"}</code>
            <div className="mt-1.5 flex items-center gap-2">
              <div className="flex-1">
                <p className="text-[11px] text-gray-500">Verify token</p>
                <code className="block break-all rounded bg-gray-100 px-2 py-1 text-[11px] text-gray-800">{status?.verifyToken || "(generate one)"}</code>
              </div>
              <button onClick={regenToken} className="h-8 shrink-0 rounded-lg border border-gray-300 px-2.5 text-[11px] font-medium text-gray-700 hover:bg-gray-100">Generate</button>
            </div>
          </div>
        </div>
      </div>

      {/* inbox */}
      <div className="grid gap-3 lg:grid-cols-[340px_1fr]">
        {/* conversations */}
        <div className="rounded-xl border border-gray-200 bg-white">
          <div className="border-b border-gray-100 p-3">
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-gray-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, phone, message…" className="h-9 w-full rounded-lg border border-gray-200 pl-8 pr-3 text-[13px] outline-none focus:border-yellow-400" />
            </div>
          </div>
          <div className="max-h-[520px] divide-y divide-gray-50 overflow-y-auto">
            {conversations.length === 0 && (
              <p className="p-6 text-center text-[12px] text-gray-400">No conversations yet — they appear here as soon as an order confirmation, OTP or customer reply happens.</p>
            )}
            {conversations.map((c) => (
              <button key={c.phone} onClick={() => { setActivePhone(c.phone); loadThread(c.phone); }}
                className={`block w-full px-3 py-2.5 text-left transition-colors ${activePhone === c.phone ? "bg-yellow-50" : "hover:bg-gray-50"}`}>
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-[13px] font-semibold text-gray-900">
                    {c.name || c.shopName || maskPhone(c.phone)}
                    {c.source === "ERP" && <span className="ml-1.5 rounded bg-black px-1.5 py-0.5 text-[9px] font-bold text-yellow-400">ERP</span>}
                  </p>
                  <span className="shrink-0 text-[10px] text-gray-400">{timeAgo(c.lastAt)}</span>
                </div>
                <div className="mt-0.5 flex items-center justify-between gap-2">
                  <p className="truncate text-[11px] text-gray-500">{c.lastDirection === "IN" ? "↩ " : ""}{c.lastBody.slice(0, 80)}</p>
                  {c.unread > 0 && (
                    <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-black px-1.5 text-[10px] font-bold text-yellow-400">{c.unread}</span>
                  )}
                </div>
                <div className="mt-0.5 flex items-center gap-1.5">
                  <span className="text-[10px] text-gray-400">{maskPhone(c.phone)}</span>
                  <StatusBadge status={c.status} />
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* thread */}
        <div className="flex min-h-[420px] flex-col rounded-xl border border-gray-200 bg-white">
          {thread ? (
            <>
              <div className="flex items-center justify-between border-b border-gray-100 px-4 py-2.5">
                <div>
                  <p className="text-[13px] font-semibold text-gray-900">
                    {threadTitle}
                    {thread.customer?.source === "ERP" && <span className="ml-1.5 rounded bg-black px-1.5 py-0.5 text-[9px] font-bold text-yellow-400">ERP</span>}
                  </p>
                  <p className="text-[11px] text-gray-500">{thread.customer ? [maskPhone(thread.customer.phone), thread.customer.city, thread.customer.tier].filter(Boolean).join(" · ") : "not linked to a customer account"}</p>
                </div>
                <div className="flex items-center gap-2">
                  {thread.customer && <StatusBadge status={thread.customer.status} />}
                  <span className={`flex items-center gap-1 text-[11px] font-medium ${live ? "text-green-600" : "text-yellow-600"}`}><Circle className="h-2 w-2 fill-current" /> {live ? "gateway live" : "demo mode"}</span>
                </div>
              </div>
              <div ref={threadRef} className="flex-1 space-y-2 overflow-y-auto bg-[repeating-linear-gradient(45deg,#fafafa,#fafafa_10px,#f5f5f5_10px,#f5f5f5_20px)] p-4">
                {thread.messages.map((m) => (
                  <div key={m.id} className={`max-w-[72%] rounded-2xl px-3 py-2 text-[12px] leading-relaxed shadow-sm ${m.direction === "OUT" ? "ml-auto rounded-br-sm bg-yellow-300 text-black" : "mr-auto rounded-bl-sm bg-white text-gray-900"}`}>
                    <p className="whitespace-pre-wrap break-words">{m.body}</p>
                    <p className="mt-1 flex items-center gap-1 text-[9px] opacity-60">
                      {new Date(m.createdAt).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" })}
                      {m.kind !== "text" && <span className="rounded bg-black/10 px-1">{m.kind}</span>}
                      {m.status === "FAILED" && <span className="rounded bg-red-500/20 px-1 font-semibold text-red-700">failed</span>}
                      {m.status === "DEMO" && <span className="rounded bg-black/10 px-1">demo</span>}
                      {m.direction === "OUT" && m.status === "SENT" && " ✓"}
                    </p>
                  </div>
                ))}
              </div>
              <div className="flex items-end gap-2 border-t border-gray-100 p-3">
                <textarea value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
                  rows={2} placeholder={`Message to ${threadTitle}… (Enter to send)`}
                  className="max-h-32 flex-1 resize-none rounded-lg border border-gray-200 p-2.5 text-[13px] outline-none focus:border-yellow-400" />
                <button onClick={send} disabled={sending || !draft.trim()} className="flex h-10 w-24 items-center justify-center gap-1.5 rounded-lg bg-black text-[13px] font-semibold text-white transition-colors hover:bg-gray-800 disabled:opacity-50">
                  <Send className="h-4 w-4" /> {sending ? "…" : "Send"}
                </button>
              </div>
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-10 text-center">
              <Send className="h-8 w-8 text-gray-300" />
              <p className="text-[13px] font-medium text-gray-500">Pick a conversation on the left</p>
              <p className="max-w-sm text-[11px] text-gray-400">Automatic order confirmations, status updates and OTPs log themselves here. Customer replies appear the moment the WhatsApp webhook is configured.</p>
            </div>
          )}
        </div>
      </div>

      {/* broadcast dialog */}
      {broadcastOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setBroadcastOpen(false)}>
          <div className="max-h-[85vh] w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="border-b border-gray-100 px-4 py-3">
              <p className="text-[14px] font-semibold text-gray-900">Broadcast a WhatsApp message</p>
              <p className="text-[11px] text-gray-500">One message to many customers at once ({status?.customersWithPhone ?? 0} approved customers have numbers).</p>
            </div>
            <div className="max-h-[50vh] overflow-y-auto p-3">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-[12px] font-medium text-gray-700">{picked.size} selected</p>
                <button onClick={() => setPicked(picked.size === customers.length ? new Set() : new Set(customers.map((c) => c.phone)))} className="text-[11px] font-medium text-blue-600 hover:underline">
                  {picked.size === customers.length ? "Clear all" : "Select all"}
                </button>
              </div>
              <div className="divide-y divide-gray-50 rounded-lg border border-gray-100">
                {customers.map((c) => (
                  <label key={c.id} className="flex cursor-pointer items-center gap-2.5 px-3 py-2 hover:bg-gray-50">
                    <input type="checkbox" checked={picked.has(c.phone)} onChange={(e) => {
                      const next = new Set(picked);
                      if (e.target.checked) next.add(c.phone); else next.delete(c.phone);
                      setPicked(next);
                    }} className="h-4 w-4 accent-black" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12px] font-medium text-gray-900">
                        {c.name}{c.shopName ? ` — ${c.shopName}` : ""}
                        {c.source === "ERP" && <span className="ml-1.5 rounded bg-black px-1 py-0.5 text-[9px] font-bold text-yellow-400">ERP</span>}
                      </p>
                      <p className="text-[11px] text-gray-500">{maskPhone(c.phone)}{c.city ? ` · ${c.city}` : ""}</p>
                    </div>
                  </label>
                ))}
              </div>
            </div>
            <div className="border-t border-gray-100 p-3">
              <textarea value={broadcastText} onChange={(e) => setBroadcastText(e.target.value)} rows={3} placeholder="Type the broadcast message…"
                className="w-full resize-none rounded-lg border border-gray-200 p-2.5 text-[13px] outline-none focus:border-yellow-400" />
              <div className="mt-2 flex justify-end gap-2">
                <button onClick={() => setBroadcastOpen(false)} className="h-9 rounded-lg border border-gray-300 px-4 text-[12px] font-medium text-gray-700 hover:bg-gray-50">Cancel</button>
                <button onClick={broadcast} disabled={broadcasting} className="h-9 rounded-lg bg-yellow-400 px-4 text-[12px] font-semibold text-black hover:bg-yellow-300 disabled:opacity-50">
                  {broadcasting ? "Sending…" : `Send to ${picked.size} customers`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
