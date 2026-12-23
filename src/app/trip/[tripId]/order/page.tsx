"use client";

/**
 * /trip/[tripId]/order — "Put Your Order" landing from a trip WhatsApp message.
 *
 * Not signed in → straight to login (OTP or password) with ?next= back here;
 * signed in → trip info, the belt's offer products, add-to-order lines and a
 * one-tap order placement (source=WHATSAPP_TRIP_CAMPAIGN, erpTripId stamped on
 * the order — never lost, ERP sync stays the existing pipeline).
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { getCustomerToken } from "@/lib/customer-session";

type TripCtx = {
  trip: { tripId: string; tripNumber: string; routeName: string; routeCode: string; warehouseCode: string; beltCode: string; towns: string[]; dispatchedAt?: string | null };
  warehouse: { id: string; name: string; city: string } | null;
  products: { id: string; name: string; sku: string; unit: string; mrp: number; dealerPrice: number; dealPrice: number; image: string; company: string }[];
};

const C = { yellow: "#FACC15", ink: "#111111", gray: "#6B7280", line: "#E5E7EB" };

export default function TripOrderPage() {
  const { tripId } = useParams<{ tripId: string }>();
  const search = useSearchParams();
  const router = useRouter();
  const ref = search.get("ref") || "";
  const [ctx, setCtx] = useState<TripCtx | null>(null);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [placing, setPlacing] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // record the ORDER button click (best effort)
    if (ref) fetch("/api/trip-link-click", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ref, kind: "ORDER" }) }).catch(() => {});
  }, [ref]);

  const load = useCallback(async () => {
    const token = getCustomerToken();
    if (!token) {
      router.replace(`/login?next=${encodeURIComponent(`/trip/${tripId}/order?customer=${search.get("customer") || ""}${ref ? `&ref=${ref}` : ""}&source=whatsapp`)}`);
      return;
    }
    try {
      const r = await fetch(`/api/trip/${tripId}/context`, { headers: { "x-customer-token": token } });
      if (r.status === 401) {
        router.replace(`/login?next=${encodeURIComponent(`/trip/${tripId}/order?source=whatsapp`)}`);
        return;
      }
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Could not load the trip");
      setCtx(d);
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not load the trip" });
    } finally {
      setLoading(false);
    }
  }, [tripId, ref, router, search]);

  useEffect(() => { load(); }, [load]);

  const lines = useMemo(
    () => Object.entries(qty).filter(([, q]) => q > 0).map(([id, q]) => ({ id, q })),
    [qty]
  );

  const placeOrder = async () => {
    const token = getCustomerToken();
    if (!token || !ctx) return;
    if (!lines.length) { setMsg({ ok: false, text: "Add at least one product" }); return; }
    setPlacing(true);
    setMsg(null);
    try {
      const me = await fetch("/api/auth/me", { headers: { "x-customer-token": token } }).then((r) => r.json());
      const body = {
        customerName: me?.customer?.shopName || me?.customer?.name || "Trip order",
        phone: (me?.customer?.phone || "").replace(/\D/g, "").slice(-10),
        email: me?.customer?.email || "",
        addressLine: me?.customer?.address || "",
        city: me?.customer?.city || "",
        pincode: me?.customer?.pincode || "",
        fulfillment: "DELIVERY",
        paymentMethod: "CREDIT",
        waOptIn: true,
        source: "WHATSAPP_TRIP_CAMPAIGN",
        erpTripId: ctx.trip.tripId,
        items: ctx.products.filter((p) => (qty[p.id] || 0) > 0).map((p) => ({ id: p.id, unitType: "SINGLE", qty: qty[p.id] })),
      };
      const r = await fetch("/api/orders", {
        method: "POST",
        headers: { "content-type": "application/json", "x-customer-token": token },
        body: JSON.stringify(body),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Order failed");
      setMsg({ ok: true, text: `Order placed (${d.order?.invoiceNo || "confirmed"}). Our team will confirm the details.` });
      setQty({});
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Order failed" });
    } finally {
      setPlacing(false);
    }
  };

  if (loading) {
    return <main style={{ minHeight: "60vh", display: "grid", placeItems: "center", color: C.gray, fontFamily: "inherit" }}>Loading trip…</main>;
  }

  return (
    <main style={{ maxWidth: 760, margin: "0 auto", padding: 16, fontFamily: "system-ui, sans-serif" }}>
      <div style={{ background: C.ink, color: "#fff", borderRadius: 16, padding: 20 }}>
        <p style={{ margin: 0, fontSize: 12, color: C.yellow, fontWeight: 700, textTransform: "uppercase" }}>Trip {ctx?.trip.tripNumber}</p>
        <h1 style={{ margin: "6px 0 4px", fontSize: 20 }}>Vehicle departing for your area</h1>
        <p style={{ margin: 0, color: "#D1D5DB", fontSize: 13 }}>
          {ctx?.trip.routeName || "Delivery route"}{ctx?.warehouse ? ` · ${ctx.warehouse.name}` : ""}
          {ctx?.trip.towns?.length ? ` · ${ctx.trip.towns.slice(0, 5).join(", ")}` : ""}
        </p>
      </div>

      {msg && (
        <p role="status" style={{ background: msg.ok ? "#ECFDF5" : "#FEF2F2", color: msg.ok ? "#065F46" : "#991B1B", padding: 12, borderRadius: 12, marginTop: 12, fontSize: 14 }}>
          {msg.text}
        </p>
      )}

      <h2 style={{ fontSize: 15, margin: "20px 0 8px" }}>Today&apos;s offers for your route</h2>
      {!ctx?.products.length && <p style={{ color: C.gray, fontSize: 14 }}>Fresh stock available for your area — open the catalog to order.</p>}
      <div style={{ display: "grid", gap: 10 }}>
        {ctx?.products.map((p) => (
          <div key={p.id} style={{ border: `1px solid ${C.line}`, borderRadius: 14, padding: 12, display: "flex", alignItems: "center", gap: 12 }}>
            <div style={{ flex: 1 }}>
              <p style={{ margin: 0, fontWeight: 600, fontSize: 14 }}>{p.name}</p>
              <p style={{ margin: "2px 0", fontSize: 12, color: C.gray }}>{p.company} · {p.unit || ""}</p>
              <p style={{ margin: 0, fontSize: 14, fontWeight: 700 }}>
                ₹{p.dealPrice > 0 ? p.dealPrice : p.dealerPrice}
                {p.dealPrice > 0 && <span style={{ color: C.gray, fontWeight: 400, textDecoration: "line-through", fontSize: 12, marginLeft: 6 }}>₹{p.mrp}</span>}
              </p>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <button onClick={() => setQty((s) => ({ ...s, [p.id]: Math.max(0, (s[p.id] || 0) - 1) }))} aria-label={`less ${p.name}`} style={{ width: 32, height: 32, borderRadius: 10, border: `1px solid ${C.line}`, background: "#fff", fontWeight: 700 }}>−</button>
              <span style={{ width: 24, textAlign: "center", fontWeight: 700 }}>{qty[p.id] || 0}</span>
              <button onClick={() => setQty((s) => ({ ...s, [p.id]: (s[p.id] || 0) + 1 }))} aria-label={`more ${p.name}`} style={{ width: 32, height: 32, borderRadius: 10, border: `1px solid ${C.line}`, background: C.yellow, fontWeight: 700 }}>+</button>
            </div>
          </div>
        ))}
      </div>

      <button
        onClick={placeOrder}
        disabled={placing || !lines.length}
        style={{ marginTop: 18, width: "100%", height: 48, borderRadius: 999, background: C.ink, color: C.yellow, fontWeight: 800, fontSize: 14, textTransform: "uppercase", opacity: placing || !lines.length ? 0.6 : 1, border: "none" }}
      >
        {placing ? "Placing…" : "Place order with this vehicle"}
      </button>
    </main>
  );
}
