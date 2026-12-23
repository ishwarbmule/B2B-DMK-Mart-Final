"use client";

/**
 * /trip/[tripId]/call — "Get a Call" landing from a trip WhatsApp message.
 *
 * The manager's personal number is never shown: this page creates a callback
 * request (admin/manager dashboard picks it up). Signed-out customers go to
 * login first (?next= returns them here — the OTP flow keeps ERP-imported
 * buyers passwordless-friendly).
 */

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { getCustomerToken } from "@/lib/customer-session";

type TripCtx = { trip: { tripId: string; tripNumber: string; routeName: string; routeCode?: string; warehouseCode: string; beltCode: string; towns: string[] } };

export default function TripCallPage() {
  const { tripId } = useParams<{ tripId: string }>();
  const search = useSearchParams();
  const router = useRouter();
  const ref = search.get("ref") || "";
  const [state, setState] = useState<"loading" | "done" | "error" | "signed-out">("loading");
  const [text, setText] = useState("");

  const submit = useCallback(async () => {
    const token = getCustomerToken();
    if (!token) {
      router.replace(`/login?next=${encodeURIComponent(`/trip/${tripId}/call?customer=${search.get("customer") || ""}${ref ? `&ref=${ref}` : ""}&source=whatsapp`)}`);
      return;
    }
    try {
      // trip info first (also verifies the link is a real dispatched trip)
      const ctxR = await fetch(`/api/trip/${tripId}/context`, { headers: { "x-customer-token": token } });
      if (ctxR.status === 401) { setState("signed-out"); return; }
      const ctx = (await ctxR.json()) as TripCtx & { error?: string };
      if (!ctxR.ok) throw new Error(ctx.error || "Trip not found");

      // record the CALLBACK click (best effort)
      if (ref) {
        fetch("/api/trip-link-click", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ref, kind: "CALLBACK" }) }).catch(() => {});
      }

      const r = await fetch("/api/callback-requests", {
        method: "POST",
        headers: { "content-type": "application/json", "x-customer-token": token },
        body: JSON.stringify({
          erpTripId: ctx.trip.tripId,
          tripNumber: ctx.trip.tripNumber,
          routeCode: ctx.trip.routeCode,
          warehouseCode: ctx.trip.warehouseCode,
          beltCode: ctx.trip.beltCode,
          source: "WHATSAPP",
        }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Could not create the callback request");
      setState("done");
      setText(d.duplicate ? "We already have your call request — our manager will ring you shortly." : "Done! Our manager will call you shortly about this trip.");
    } catch (e) {
      setState("error");
      setText(e instanceof Error ? e.message : "Could not create the callback request");
    }
  }, [tripId, ref, router, search]);

  useEffect(() => { submit(); }, [submit]);

  return (
    <main style={{ maxWidth: 560, margin: "0 auto", padding: 24, minHeight: "60vh", display: "grid", placeItems: "center", fontFamily: "system-ui, sans-serif" }}>
      <div style={{ background: "#111", color: "#fff", borderRadius: 20, padding: 28, width: "100%", textAlign: "center" }}>
        <div style={{ fontSize: 40, marginBottom: 8 }}>📞</div>
        {state === "loading" && <p style={{ color: "#9CA3AF" }}>Creating your call request…</p>}
        {state === "done" && (
          <>
            <h1 style={{ fontSize: 20, color: "#FACC15", margin: "0 0 8px" }}>Call requested</h1>
            <p style={{ color: "#D1D5DB", fontSize: 14 }}>{text}</p>
          </>
        )}
        {state === "error" && (
          <>
            <h1 style={{ fontSize: 20, color: "#F87171", margin: "0 0 8px" }}>Something went wrong</h1>
            <p style={{ color: "#D1D5DB", fontSize: 14 }}>{text}</p>
          </>
        )}
        {state === "signed-out" && (
          <>
            <h1 style={{ fontSize: 20, color: "#FACC15", margin: "0 0 8px" }}>Sign in first</h1>
            <p style={{ color: "#D1D5DB", fontSize: 14 }}>Redirecting you to sign in…</p>
          </>
        )}
        <button onClick={() => router.push("/home")} style={{ marginTop: 18, background: "#FACC15", color: "#111", border: "none", borderRadius: 999, padding: "12px 24px", fontWeight: 800, fontSize: 13, textTransform: "uppercase" }}>
          Go to store
        </button>
      </div>
    </main>
  );
}
