"use client";

/**
 * TripCampaignsModule — admin panel "Trip Campaigns" section.
 *
 * One module, four tabs:
 *  • Campaigns  — ERP trip events → WhatsApp campaigns (targets/sent/failed, retry)
 *  • Callbacks  — "Get a Call" requests board (status workflow + notes)
 *  • Mapping    — customer belt/route mapping (unmapped list + manual override)
 *  • Master     — belt/town import, poll trigger, QR device status
 */

import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw, Truck, PhoneCall, MapPinned, Database, Send, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { api, ModuleHeader } from "./ui-bits";

type Campaign = {
  id: string; tripEventId: string; erpTripId: string; tripNumber: string; routeCode: string; routeName: string;
  warehouseCode: string; beltCode: string; templateName: string; totalTargetCustomers: number;
  sentCount: number; failedCount: number; status: string; createdAt: string; completedAt: string | null;
};
type TripEvent = {
  id: string; eventId: string; eventType: string; tripId: string; tripNumber: string; routeCode: string;
  routeName: string; beltCode: string; warehouseCode: string; status: string; processingStatus: string;
  processingError: string; receivedAt: string; dispatchedAt: string | null; townsJson: string;
};
type Callback = {
  id: string; customerId: string; customerName: string; mobileNumber: string; town: string;
  tripNumber: string; routeCode: string; status: string; notes: string; createdAt: string;
};
type MappingRow = {
  id: string; customerId: string; townRaw: string; beltCode: string; routeCode: string;
  matchMethod: string; matchConfidence: number; isManualOverride: boolean;
  customer?: { id: string; name: string; shopName: string; phone: string; city: string; status: string } | null;
  suggestion: { beltCode: string; townRaw: string; confidence: number };
};
type Overview = {
  campaigns: Campaign[];
  events: TripEvent[];
  callbacks: Callback[];
  waStatus: string;
  mappingStats: { total: number; mapped: number; unmapped: number };
  master: { belts: number; towns: number; lastPoll: { value: string } | null };
};

const BELTS = ["PUNE", "KOLHAR", "REST_MH", "UNMAPPED"];
const CB_STATUS = ["NEW", "CALLING", "ORDER_PLACED", "NO_RESPONSE", "CLOSED"];
const statusColor: Record<string, string> = {
  COMPLETED: "bg-emerald-50 text-emerald-700", PARTIALLY_FAILED: "bg-amber-50 text-amber-700",
  FAILED: "bg-red-50 text-red-700", RUNNING: "bg-blue-50 text-blue-700", PENDING: "bg-gray-100 text-gray-600",
  SENT: "bg-emerald-50 text-emerald-700", NEW: "bg-yellow-50 text-yellow-800", CALLING: "bg-blue-50 text-blue-700",
  ORDER_PLACED: "bg-emerald-50 text-emerald-700", NO_RESPONSE: "bg-amber-50 text-amber-700", CLOSED: "bg-gray-100 text-gray-500",
  SKIPPED: "bg-gray-100 text-gray-500", PROCESSING: "bg-blue-50 text-blue-700",
};
const chip = (s: string) => (
  <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-bold ${statusColor[s] || "bg-gray-100 text-gray-600"}`}>{s}</span>
);

export function TripCampaignsModule({ token }: { token: string }) {
  const [tab, setTab] = useState<"campaigns" | "callbacks" | "mapping" | "master">("campaigns");
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string>("");
  const [detail, setDetail] = useState<{ campaign: Campaign; logs: { id: string; status: string; customer?: { shopName: string; name: string; phone: string; city: string } | null }[] } | null>(null);
  const [mappingRows, setMappingRows] = useState<MappingRow[]>([]);
  const [mappingStats, setMappingStats] = useState<{ total: number; mapped: number; unmapped: number; manual?: number } | null>(null);
  const [mappingFilter, setMappingFilter] = useState<"unmapped" | "all">("unmapped");

  const call = api(token);
  const load = useCallback(async () => {
    try {
      const d = await call("/api/admin/trip?view=overview");
      setData(d);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not load trip campaigns");
    } finally {
      setLoading(false);
    }
  }, [call]);

  useEffect(() => { load(); }, [load]);

  const loadMapping = useCallback(async () => {
    try {
      const d = await call(`/api/admin/trip?view=mapping&filter=${mappingFilter}`);
      setMappingRows(d.rows || []);
      setMappingStats(d.stats || null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not load mapping");
    }
  }, [call, mappingFilter]);

  useEffect(() => { if (tab === "mapping") loadMapping(); }, [tab, loadMapping]);

  const act = async (payload: Record<string, unknown>, label: string) => {
    setBusy(label);
    try {
      const r = await call("/api/admin/trip", { method: "POST", body: JSON.stringify(payload) });
      toast.success(`${label}: ${r.detail || r.message || "done"}${typeof r.sent === "number" ? ` (sent ${r.sent}, failed ${r.failed})` : ""}${typeof r.inserted === "number" ? ` (new ${r.inserted}, dup ${r.duplicates})` : ""}`);
      await load();
      if (tab === "mapping") await loadMapping();
      return r;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : `${label} failed`);
    } finally {
      setBusy("");
    }
  };

  const openDetail = async (id: string) => {
    setBusy("detail");
    try {
      const d = await call(`/api/admin/trip?view=campaign&id=${id}`);
      setDetail(d);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not load campaign");
    } finally {
      setBusy("");
    }
  };

  const TABS = [
    { id: "campaigns" as const, label: "Campaigns", icon: Truck },
    { id: "callbacks" as const, label: "Callbacks", icon: PhoneCall },
    { id: "mapping" as const, label: "Location Mapping", icon: MapPinned },
    { id: "master" as const, label: "Master & Sync", icon: Database },
  ];

  return (
    <div>
      <ModuleHeader title="Trip Campaigns" sub="ERP trip dispatch → WhatsApp alerts with order + callback actions">
        <button onClick={load} disabled={loading} className="flex items-center gap-1.5 rounded-full border border-gray-200 px-3 py-1.5 text-xs font-bold text-gray-600 hover:bg-gray-50">
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
        </button>
      </ModuleHeader>

      <div className="mb-4 flex gap-2">
        {TABS.map((t) => (
          <button key={t.id} onClick={() => setTab(t.id)} className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold ${tab === t.id ? "bg-gray-900 text-yellow-400" : "border border-gray-200 text-gray-600 hover:bg-gray-50"}`}>
            <t.icon className="h-3.5 w-3.5" /> {t.label}
          </button>
        ))}
      </div>

      {loading && <p className="flex items-center gap-2 p-6 text-sm text-gray-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>}

      {!loading && tab === "campaigns" && data && (
        <div className="space-y-4">
          <div className="rounded-xl border border-gray-200 bg-white p-4">
            <p className="text-xs font-bold text-gray-500">WhatsApp device: {chip(data.waStatus === "connected" ? "SENT" : "FAILED")}</p>
            <p className="mt-1 text-[12px] text-gray-400">Campaigns send only while the QR device is connected. Offline trips park as PENDING and can be run below.</p>
          </div>

          <div className="rounded-xl border border-gray-200 bg-white">
            <div className="border-b border-gray-100 px-4 py-3 text-xs font-bold uppercase tracking-wide text-gray-500">Trip events (latest ERP triggers)</div>
            <div className="divide-y divide-gray-50">
              {data.events.length === 0 && <p className="p-4 text-sm text-gray-400">No trip events yet — the ERP webhook or the poller fills this list.</p>}
              {data.events.map((ev) => (
                <div key={ev.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-[13px]">
                  <span className="font-bold">{ev.tripNumber || ev.tripId}</span>
                  <span className="text-gray-500">{ev.eventType}</span>
                  <span className="text-gray-400">{ev.routeCode} · {ev.beltCode || "—"}</span>
                  {chip(ev.processingStatus)}
                  {ev.processingStatus === "PENDING" && (
                    <button onClick={() => act({ action: "run-campaign", eventId: ev.id }, "Run campaign")} disabled={busy === "Run campaign"} className="flex items-center gap-1 rounded-full bg-gray-900 px-2.5 py-1 text-[11px] font-bold text-yellow-400 disabled:opacity-50">
                      <Send className="h-3 w-3" /> Run now
                    </button>
                  )}
                  {ev.processingError && <span className="w-full text-[11px] text-red-500">{ev.processingError}</span>}
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-gray-200 bg-white">
            <div className="border-b border-gray-100 px-4 py-3 text-xs font-bold uppercase tracking-wide text-gray-500">Campaigns</div>
            <div className="divide-y divide-gray-50">
              {data.campaigns.length === 0 && <p className="p-4 text-sm text-gray-400">No campaigns yet.</p>}
              {data.campaigns.map((c) => (
                <div key={c.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-[13px]">
                  <div className="min-w-[180px]">
                    <p className="font-bold">{c.tripNumber || c.erpTripId || "Trip"}</p>
                    <p className="text-[11px] text-gray-400">{c.routeName || c.routeCode} · {c.beltCode || "—"} · {new Date(c.createdAt).toLocaleString("en-IN")}</p>
                  </div>
                  {chip(c.status)}
                  <span className="text-gray-600">targets <b>{c.totalTargetCustomers}</b></span>
                  <span className="text-emerald-600">sent <b>{c.sentCount}</b></span>
                  <span className="text-red-500">failed <b>{c.failedCount}</b></span>
                  <button onClick={() => openDetail(c.id)} className="ml-auto rounded-full border border-gray-200 px-3 py-1 text-[11px] font-bold text-gray-600 hover:bg-gray-50">Detail</button>
                  {c.failedCount > 0 && (
                    <button onClick={() => act({ action: "retry-campaign", campaignId: c.id }, "Retry failed")} disabled={busy === "Retry failed"} className="flex items-center gap-1 rounded-full bg-yellow-400 px-3 py-1 text-[11px] font-bold text-gray-900 disabled:opacity-50">
                      <RotateCcw className="h-3 w-3" /> Retry failed
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {!loading && tab === "callbacks" && data && (
        <div className="rounded-xl border border-gray-200 bg-white">
          <div className="border-b border-gray-100 px-4 py-3 text-xs font-bold uppercase tracking-wide text-gray-500">Callback requests (customer taps &quot;Get a Call&quot;)</div>
          <div className="divide-y divide-gray-50">
            {data.callbacks.length === 0 && <p className="p-4 text-sm text-gray-400">No callback requests yet.</p>}
            {data.callbacks.map((cb) => (
              <div key={cb.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-[13px]">
                <div className="min-w-[200px]">
                  <p className="font-bold">{cb.customerName}</p>
                  <p className="text-[11px] text-gray-400">{cb.town || "—"} · <a className="text-blue-600" href={`tel:${cb.mobileNumber}`}>{cb.mobileNumber}</a></p>
                </div>
                <span className="text-gray-500">{cb.tripNumber || cb.routeCode || "trip"}</span>
                {chip(cb.status)}
                <select
                  value={cb.status}
                  onChange={(e) => act({ action: "update-callback", callbackId: cb.id, status: e.target.value }, "Update status")}
                  className="rounded-lg border border-gray-200 px-2 py-1 text-[12px]"
                >
                  {CB_STATUS.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
                <input
                  placeholder="notes…"
                  defaultValue={cb.notes}
                  onBlur={(e) => { if (e.target.value !== cb.notes) act({ action: "update-callback", callbackId: cb.id, notes: e.target.value }, "Save notes"); }}
                  className="min-w-[160px] flex-1 rounded-lg border border-gray-200 px-2 py-1 text-[12px]"
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {!loading && tab === "mapping" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-4 text-[13px]">
            <span className="font-bold text-gray-700">Customers: {mappingStats?.total ?? "—"}</span>
            <span className="text-emerald-600">mapped: {mappingStats?.mapped ?? "—"}</span>
            <span className="text-amber-600">unmapped: {mappingStats?.unmapped ?? "—"}</span>
            <div className="ml-auto flex gap-2">
              <button onClick={() => act({ action: "remap-customers" }, "Auto-map customers")} disabled={busy === "Auto-map customers"} className="rounded-full bg-gray-900 px-3 py-1.5 text-[11px] font-bold text-yellow-400 disabled:opacity-50">
                Auto-map all customers
              </button>
              <button onClick={() => setMappingFilter((f) => (f === "unmapped" ? "all" : "unmapped"))} className="rounded-full border border-gray-200 px-3 py-1.5 text-[11px] font-bold text-gray-600">
                Show: {mappingFilter}
              </button>
            </div>
          </div>
          <div className="rounded-xl border border-gray-200 bg-white">
            <div className="divide-y divide-gray-50">
              {mappingRows.length === 0 && <p className="p-4 text-sm text-gray-400">Nothing to show — every customer is mapped 🎉</p>}
              {mappingRows.map((m) => (
                <div key={m.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-[13px]">
                  <div className="min-w-[200px]">
                    <p className="font-bold">{m.customer?.shopName || m.customer?.name || m.customerId}</p>
                    <p className="text-[11px] text-gray-400">city: &quot;{m.customer?.city || "—"}&quot; · {m.customer?.phone}</p>
                  </div>
                  <span className="text-gray-500">belt: <b>{m.beltCode}</b>{m.isManualOverride ? " (manual)" : ""}</span>
                  {!m.isManualOverride && m.suggestion.beltCode !== "UNMAPPED" && (
                    <span className="text-blue-600">suggest: {m.suggestion.beltCode} / {m.suggestion.townRaw}</span>
                  )}
                  <select
                    defaultValue=""
                    onChange={(e) => { if (e.target.value) act({ action: "override-mapping", customerId: m.customerId, beltCode: e.target.value }, "Assign belt"); }}
                    className="rounded-lg border border-gray-200 px-2 py-1 text-[12px]"
                  >
                    <option value="">assign belt…</option>
                    {BELTS.map((b) => <option key={b} value={b}>{b}</option>)}
                  </select>
                  <input
                    placeholder="route code (optional)"
                    defaultValue={m.routeCode}
                    onBlur={(e) => { if (e.target.value !== m.routeCode) act({ action: "override-mapping", customerId: m.customerId, beltCode: m.beltCode, routeCode: e.target.value }, "Set route"); }}
                    className="w-[150px] rounded-lg border border-gray-200 px-2 py-1 text-[12px]"
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {!loading && tab === "master" && data && (
        <div className="space-y-3">
          <div className="rounded-xl border border-gray-200 bg-white p-4 text-[13px]">
            <p className="font-bold text-gray-700">Master data</p>
            <p className="mt-1 text-gray-500">belts: <b>{data.master.belts}</b> · towns: <b>{data.master.towns}</b> · last poll event id: <b>{data.master.lastPoll?.value || "—"}</b></p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button onClick={() => act({ action: "seed-master" }, "Import master")} disabled={busy === "Import master"} className="rounded-full bg-gray-900 px-3 py-1.5 text-[11px] font-bold text-yellow-400 disabled:opacity-50">
                Import belts + towns (266)
              </button>
              <button onClick={() => act({ action: "poll-now" }, "Poll ERP now")} disabled={busy === "Poll ERP now"} className="rounded-full border border-gray-200 px-3 py-1.5 text-[11px] font-bold text-gray-600 disabled:opacity-50">
                Poll ERP now
              </button>
            </div>
            <p className="mt-2 text-[11px] text-gray-400">
              Webhook URL for ERP: <code className="rounded bg-gray-50 px-1">POST /api/webhooks/erp/trip-dispatched</code> (X-ERP-Signature: HMAC SHA256 of the raw body with ERP_WEBHOOK_SECRET). Polling cron: <code className="rounded bg-gray-50 px-1">/api/cron/trip-poll?key=…</code> every 2 min.
            </p>
          </div>
        </div>
      )}

      {detail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setDetail(null)}>
          <div className="max-h-[80vh] w-full max-w-2xl overflow-auto rounded-2xl bg-white p-4" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between">
              <p className="text-sm font-bold">Campaign {detail.campaign.tripNumber}</p>
              <button onClick={() => setDetail(null)} className="text-xs font-bold text-gray-400">close</button>
            </div>
            <div className="divide-y divide-gray-50 text-[13px]">
              {detail.logs.map((l) => (
                <div key={l.id} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="min-w-[160px] font-bold">{l.customer?.shopName || l.customer?.name}</span>
                  <span className="text-gray-400">{l.customer?.phone} · {l.customer?.city}</span>
                  {chip(l.status)}
                </div>
              ))}
              {detail.logs.length === 0 && <p className="py-2 text-gray-400">No notifications yet.</p>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
