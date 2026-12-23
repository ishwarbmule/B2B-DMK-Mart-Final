"use client";

/**
 * B2B CUSTOMER MANAGEMENT (ERP) — a dedicated admin section for customers
 * pulled read-only from the Hostinger ERP database. Every imported customer
 * wears the black "ERP" badge so the team can tell ERP-sourced buyers from
 * website-registered ones at a glance.
 *
 * Setup flow: Detect (auto-find the ERP Customer table + columns) → tick which
 * ERP customerType values are B2B → Import/Sync. The ERP stays strictly
 * read-only; only local rows (source="ERP") are created/updated.
 *
 * Imported customers log in passwordless via WhatsApp/SMS OTP and pass the
 * same profile-completion gate as website buyers before they can purchase.
 */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Database, Download, RefreshCcw, Search, ShieldCheck, ShieldX } from "lucide-react";
import { ModuleHeader, StatusBadge } from "./ui-bits";

interface Mapping {
  table: string; idCol: string; nameCol: string; firmCol?: string; cityCol?: string;
  stateCol?: string; gstinCol?: string; phoneCol?: string; emailCol?: string;
  addressCol?: string; typeCol?: string; tierCol?: string; activeCol?: string; updatedCol?: string;
}
interface Status {
  mapping: Mapping | null;
  counts: { local: number; pending: number; approved: number; suspended: number };
  erpOk: boolean;
}
interface Row {
  id: string; name: string; shopName: string; phone: string; email: string;
  gstin: string; address: string; city: string; pincode: string;
  customerType: string; tier: string; status: string; source: string; erpId: string;
  erpType: string; erpSyncedAt: string | null;
  profileComplete: boolean; profilePercent: number; missing: string[];
}

const B2B_TYPE_MATCH = /b2b|wholesale|whole_sale|retail|dealer|distributor|semi/i;

export function B2bCustomersModule({ token }: { token: string }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [mapping, setMapping] = useState<Mapping | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [types, setTypes] = useState<string[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [importStatus, setImportStatus] = useState<"PENDING" | "APPROVED">("PENDING");
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<string>("");
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [loading, setLoading] = useState(false);

  const call = useCallback(async (path: string, init?: RequestInit) => {
    const res = await fetch(path, { ...init, headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...(init?.headers || {}) } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }, [token]);

  const loadStatus = useCallback(async () => {
    try {
      const d = await call("/api/admin/erp-customers?view=status");
      setStatus(d);
      if (d.mapping) setMapping(d.mapping);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Status failed"); }
  }, [call]);

  const loadRows = useCallback(async () => {
    setLoading(true);
    try {
      const d = await call(`/api/admin/erp-customers?view=list&q=${encodeURIComponent(q)}&status=${statusFilter}`);
      setRows(d.rows ?? []);
      setTotal(d.total ?? 0);
    } catch (e) { toast.error(e instanceof Error ? e.message : "List failed"); }
    finally { setLoading(false); }
  }, [call, q, statusFilter]);

  useEffect(() => { loadStatus(); }, [loadStatus]);
  useEffect(() => { loadRows(); }, [loadRows]);

  const detect = async () => {
    setDetecting(true);
    try {
      const d = await call("/api/admin/erp-customers", { method: "POST", body: JSON.stringify({ action: "detect" }) });
      setMapping(d.mapping);
      toast.success(`Detected ERP table "${d.mapping.table}"`);
      // save immediately so types can load
      await call("/api/admin/erp-customers", { method: "POST", body: JSON.stringify({ action: "save-mapping", mapping: d.mapping }) });
      await loadStatus();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Detect failed"); }
    finally { setDetecting(false); }
  };

  const loadTypes = async () => {
    try {
      const d = await call("/api/admin/erp-customers?view=types");
      setTypes(d.values ?? []);
      const auto = new Set((d.values ?? []).filter((v: string) => B2B_TYPE_MATCH.test(v)));
      setPicked(auto.size ? auto : new Set(d.values ?? []));
      toast.success(`${(d.values ?? []).length} customer types found in "${d.table}"`);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Types failed"); }
  };

  const sync = async () => {
    if (picked.size === 0) { toast.error("Tick at least one B2B customer type"); return; }
    setSyncing(true);
    setSyncResult("");
    try {
      const d = await call("/api/admin/erp-customers", { method: "POST", body: JSON.stringify({ action: "sync", types: [...picked], importStatus }) });
      const r = d.result;
      setSyncResult(
        `Scanned ${r.seen} ERP B2B customers — imported ${r.created}, refreshed ${r.updated}, ` +
        `unchanged ${r.skippedUnchanged}, no-phone ${r.skippedNoPhone}, phone conflicts ${r.conflicts.length}` +
        (r.errors.length ? `, ${r.errors.length} errors: ${r.errors.slice(0, 3).join(" · ")}` : "")
      );
      toast.success(`ERP sync done — ${r.created} imported, ${r.updated} refreshed`);
      await loadRows();
      await loadStatus();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Sync failed"); }
    finally { setSyncing(false); }
  };

  const setStatusOf = async (id: string, next: string) => {
    try {
      const r = (await call("/api/admin/erp-customers", { method: "POST", body: JSON.stringify({ action: "set-status", id, status: next }) })) as {
        ok: boolean; loginId?: string; startPasswordAssigned?: boolean; startPassword?: string;
      };
      setRows((list) => list.map((row) => (row.id === id ? { ...row, status: next } : row)));
      // the approval hands out login credentials — tell the admin what to share
      toast.success(
        next === "APPROVED" && r.startPasswordAssigned
          ? `Approved — login ID ${r.loginId || "(mobile)"}, start password ${r.startPassword || "123456"} (customer sets their own on first login)`
          : `Customer ${next.toLowerCase()}`,
      );
      await loadStatus();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Update failed"); }
  };

  const approveAllPending = async () => {
    const pending = rows.filter((r) => r.status === "PENDING");
    for (const r of pending) await setStatusOf(r.id, "APPROVED");
    if (pending.length) toast.success(`${pending.length} customers approved`);
  };

  const statusById = (s: string) => {
    switch (s) {
      case "APPROVED": return <StatusBadge status="APPROVED" />;
      case "PENDING": return <StatusBadge status="PENDING" />;
      default: return <StatusBadge status="SUSPENDED" />;
    }
  };

  return (
    <div className="space-y-4">
      <ModuleHeader title="B2B Customer Management (ERP)" sub="Customers imported read-only from the ERP database — each one carries the black ERP badge. They buy through the website/app exactly like website-registered customers.">
        <button onClick={detect} disabled={detecting} className="flex h-9 items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 text-[12px] font-medium text-gray-700 hover:bg-gray-100 disabled:opacity-50">
          <RefreshCcw className={`h-4 w-4 ${detecting ? "animate-spin" : ""}`} /> Detect ERP mapping
        </button>
        {mapping && (
          <button onClick={loadTypes} className="flex h-9 items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 text-[12px] font-medium text-gray-700 hover:bg-gray-100">
            Load B2B types
          </button>
        )}
        <button onClick={sync} disabled={syncing || picked.size === 0} className="flex h-9 items-center gap-1.5 rounded-lg bg-black px-3 text-[12px] font-semibold text-white hover:bg-gray-800 disabled:opacity-50">
          <Download className="h-4 w-4" /> {syncing ? "Syncing…" : "Import / Sync now"}
        </button>
      </ModuleHeader>

      {/* counts + ERP health */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[
          { label: "ERP customers", value: status?.counts.local ?? 0 },
          { label: "Pending approval", value: status?.counts.pending ?? 0 },
          { label: "Approved", value: status?.counts.approved ?? 0 },
          { label: "Suspended", value: status?.counts.suspended ?? 0 },
          { label: "ERP connection", value: status ? (status.erpOk ? "OK" : "down") : "…", warn: status && !status.erpOk },
        ].map((s) => (
          <div key={s.label} className="rounded-xl border border-gray-200 bg-white p-3">
            <p className="text-[11px] text-gray-500">{s.label}</p>
            <p className={`text-[18px] font-bold ${s.warn ? "text-red-600" : "text-gray-900"}`}>{s.value}</p>
          </div>
        ))}
      </div>

      {/* mapping + type picker */}
      <div className="grid gap-3 lg:grid-cols-2">
        <div className="rounded-xl border border-gray-200 bg-white p-4">
          <p className="flex items-center gap-1.5 text-[12px] font-semibold text-gray-800"><Database className="h-4 w-4" /> ERP mapping (read-only)</p>
          {mapping ? (
            <div className="mt-2 space-y-1 text-[12px] text-gray-600">
              <p>Table <code className="rounded bg-gray-100 px-1.5 py-0.5 font-semibold text-gray-900">{mapping.table}</code> · ID <code className="rounded bg-gray-100 px-1.5 py-0.5">{mapping.idCol}</code> · Name <code className="rounded bg-gray-100 px-1.5 py-0.5">{mapping.nameCol}</code></p>
              <p className="text-[11px]">Phone <code className="rounded bg-gray-100 px-1">{mapping.phoneCol || "—"}</code> · City <code className="rounded bg-gray-100 px-1">{mapping.cityCol || "—"}</code> · GSTIN <code className="rounded bg-gray-100 px-1">{mapping.gstinCol || "—"}</code> · Type <code className="rounded bg-gray-100 px-1">{mapping.typeCol || "—"}</code> · Tier <code className="rounded bg-gray-100 px-1">{mapping.tierCol || "—"}</code></p>
              <p className="text-[11px] leading-relaxed text-gray-500">The ERP database is NEVER written to — imports only read rows and create/refresh local copies marked <b>source = ERP</b>.</p>
              {syncResult && <p className="mt-2 rounded-lg bg-yellow-50 px-2.5 py-2 text-[11px] font-medium text-yellow-900">{syncResult}</p>}
            </div>
          ) : (
            <p className="mt-2 text-[12px] text-gray-500">Click <b>Detect ERP mapping</b> — it finds the customer table and column names automatically (works with the ERP `Customer` table layout).</p>
          )}
        </div>

        <div className="rounded-xl border border-gray-200 bg-white p-4">
          <p className="text-[12px] font-semibold text-gray-800">Which ERP customer types are B2B?</p>
          {types.length === 0 ? (
            <p className="mt-2 text-[12px] text-gray-500">Load B2B types — the ERP customerType values appear here (B2B-looking ones are pre-ticked).</p>
          ) : (
            <>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {types.map((t) => (
                  <button key={t} onClick={() => {
                    const next = new Set(picked);
                    if (next.has(t)) next.delete(t); else next.add(t);
                    setPicked(next);
                  }} className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${picked.has(t) ? "bg-black text-yellow-400" : "border border-gray-300 bg-white text-gray-600 hover:bg-gray-100"}`}>
                    {t}
                  </button>
                ))}
              </div>
              <div className="mt-3 flex items-center gap-3 text-[12px]">
                <span className="font-medium text-gray-700">Import new customers as</span>
                {(["PENDING", "APPROVED"] as const).map((s) => (
                  <button key={s} onClick={() => setImportStatus(s)} className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${importStatus === s ? "bg-yellow-400 text-black" : "border border-gray-300 text-gray-600"}`}>
                    {s === "PENDING" ? "Pending approval (recommended)" : "Approved"}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      {/* list */}
      <div className="rounded-xl border border-gray-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 p-3">
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-gray-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, phone, city…" className="h-9 w-64 rounded-lg border border-gray-200 pl-8 pr-3 text-[13px] outline-none focus:border-yellow-400" />
            </div>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="h-9 rounded-lg border border-gray-200 px-2 text-[12px] text-gray-700 outline-none focus:border-yellow-400">
              <option value="">All statuses</option>
              <option value="PENDING">Pending</option>
              <option value="APPROVED">Approved</option>
              <option value="SUSPENDED">Suspended</option>
            </select>
          </div>
          <div className="flex items-center gap-2">
            <p className="text-[12px] text-gray-500">{loading ? "Loading…" : `${total} ERP customers`}</p>
            <button onClick={approveAllPending} disabled={!rows.some((r) => r.status === "PENDING")} className="flex h-9 items-center gap-1.5 rounded-lg border border-green-300 bg-green-50 px-3 text-[12px] font-medium text-green-800 hover:bg-green-100 disabled:opacity-40">
              <ShieldCheck className="h-4 w-4" /> Approve all shown pending
            </button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12px]">
            <thead>
              <tr className="border-b border-gray-100 text-[11px] uppercase tracking-wide text-gray-400">
                <th className="px-3 py-2">Customer (ERP)</th>
                <th className="px-3 py-2">Contact</th>
                <th className="px-3 py-2">City</th>
                <th className="px-3 py-2">ERP type</th>
                <th className="px-3 py-2">Tier</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Profile</th>
                <th className="px-3 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {rows.map((r) => (
                <tr key={r.id} className="hover:bg-gray-50">
                  <td className="px-3 py-2">
                    <p className="flex items-center gap-1.5 font-semibold text-gray-900">
                      {r.name}
                      <span className="rounded bg-black px-1.5 py-0.5 text-[9px] font-bold text-yellow-400">ERP</span>
                    </p>
                    <p className="text-[11px] text-gray-500">{r.shopName || "—"} · ID {r.erpId.slice(0, 12)}</p>
                  </td>
                  <td className="px-3 py-2 text-gray-700">+91 {r.phone}<br /><span className="text-[10px] text-gray-400">{r.email || "no email"}</span></td>
                  <td className="px-3 py-2 text-gray-700">{r.city || "—"}</td>
                  <td className="px-3 py-2"><span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] text-gray-700">{r.erpType || r.customerType}</span></td>
                  <td className="px-3 py-2 text-gray-700">{r.tier}</td>
                  <td className="px-3 py-2">{statusById(r.status)}</td>
                  <td className="px-3 py-2">
                    {r.profileComplete ? (
                      <span className="rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-semibold text-green-700">Complete</span>
                    ) : (
                      <span title={r.missing.join(", ")} className="rounded-full bg-yellow-100 px-2 py-0.5 text-[11px] font-semibold text-yellow-800">
                        {r.profilePercent}% — {r.missing.length} missing
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex justify-end gap-1.5">
                      {r.status !== "APPROVED" && (
                        <button onClick={() => setStatusOf(r.id, "APPROVED")} className="flex h-7 items-center gap-1 rounded-md border border-green-300 bg-green-50 px-2 text-[11px] font-medium text-green-800 hover:bg-green-100">
                          <ShieldCheck className="h-3 w-3" /> Approve
                        </button>
                      )}
                      {r.status !== "SUSPENDED" && (
                        <button onClick={() => setStatusOf(r.id, "SUSPENDED")} className="flex h-7 items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2 text-[11px] font-medium text-red-700 hover:bg-red-100">
                          <ShieldX className="h-3 w-3" /> Suspend
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {!loading && rows.length === 0 && (
                <tr><td colSpan={8} className="px-3 py-8 text-center text-[12px] text-gray-400">
                  No ERP customers imported yet — run Detect → Import above.
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
