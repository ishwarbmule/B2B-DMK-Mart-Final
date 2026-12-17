"use client";

/**
 * Checkout dialog with the fulfillment popup:
 *   gate → login/create-account required to place an order (guest cart stays free)
 *   mode → "How would you like your order?" PICKUP (your tier price at the warehouse) vs
 *          DELIVERY (single-piece pricing) + nearest-warehouse picker for pickup
 *   address → delivery address form (delivery only)
 *   pay  → PICKUP: order details + confirm order ONLY (no payment options, no dispatch preference)
 *          DELIVERY: order details + dispatch preference + confirm (no payment options anywhere)
 *   No GST anywhere — DMK Mart does not charge or provide GST.
 */
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { AlertTriangle, BadgeCheck, CheckCircle2, KeyRound, MapPin, MessageCircle, Store, Truck } from "lucide-react";
import { toast } from "sonner";
import { useCartStore, cartTotals, formatINR, unitPriceFor } from "@/lib/store";
import { useHydrated } from "@/hooks/use-hydrated";
import { getCustomerToken } from "@/lib/customer-session";
import { useCustomerSession, type SessionWarehouse } from "@/lib/customer-client";
import type { Fulfillment } from "@/lib/pricing";

const SLOTS = ["Standard dispatch (48h)", "Express 2-day", "Weekly scheduled"];
// No payment methods anywhere — DMK Mart does not collect payments online.
// "UPI" is sent silently for API/database compatibility only, never shown to customers.

interface Props {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  couponCode?: string;
  couponDisc?: number;
}

type Step = "gate" | "mode" | "address" | "pay" | "done";

export function CheckoutDialog({ open, onOpenChange, couponCode = "", couponDisc = 0 }: Props) {
  const hydrated = useHydrated();
  const router = useRouter();
  const items = useCartStore((s) => s.items);
  const clearCart = useCartStore((s) => s.clearCart);
  const cartFulfillment = useCartStore((s) => s.fulfillment);
  const setCartFulfillment = useCartStore((s) => s.setFulfillment);
  const salesman = useCartStore((s) => s.salesman); // picked in the cart — saved on the order
  const customer = useCustomerSession((s) => s.customer);
  const warehouses = useCustomerSession((s) => s.warehouses); // nearest-first for this buyer
  const nearestWarehouse = useCustomerSession((s) => s.nearestWarehouse); // buyer's registered-area godown
  const sessionLoaded = useCustomerSession((s) => s.loaded);

  useEffect(() => { if (open) useCustomerSession.getState().load(); }, [open]);

  const [step, setStep] = useState<Step>("mode");
  const [fulfillment, setFulfillment] = useState<Fulfillment>("DELIVERY");
  const [pickupWh, setPickupWh] = useState("");
  const [placing, setPlacing] = useState(false);
  const [result, setResult] = useState<{ invoiceNo: string; grandTotal: number; otp: string; phone: string } | null>(null);
  const [form, setForm] = useState({
    customerName: "", phone: "", email: "", addressLine: "", city: "", pincode: "",
    slot: SLOTS[0], paymentMethod: "UPI", note: "",
  });
  const [waOptIn, setWaOptIn] = useState(true);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // reset the flow each time the dialog opens — seed the mode from the cart drawer's toggle
  useEffect(() => {
    if (!open) return;
    setStep(sessionLoaded && !customer ? "gate" : "mode");
    setFulfillment(cartFulfillment);
    setResult(null);
    const cookieWh = document.cookie.match(/(?:^|; )dmk_wh=([^;]+)/)?.[1] ?? "";
    if (cookieWh) setPickupWh(cookieWh);
    else if (warehouses.length) setPickupWh((cur) => cur || warehouses[0].id);
    const c = useCustomerSession.getState().customer;
    if (c) {
      setForm((f) => ({
        ...f,
        customerName: f.customerName || c.shopName || c.name,
        phone: f.phone || c.phone,
        email: f.email || c.email || "",
        addressLine: f.addressLine || c.city ? f.addressLine : "",
        city: f.city || c.city,
        pincode: f.pincode || c.pincode,
      }));
    }
  }, [open, sessionLoaded, customer, cartFulfillment, warehouses]);

  // HIDDEN RATE MODES — "no pickup pricing showing" / "no delivery pricing showing".
  // The admin can switch an entire rate off for this buyer (all brands & products):
  // that option never renders in the mode step, and once the session (and its pricing
  // authority) is loaded a persisted selection of the hidden mode falls back to the
  // rate this buyer CAN see — cart store corrected too so drawer and dialog agree.
  // With BOTH rates hidden the mode step shows a "pricing on request" notice.
  const pickupOff = !!customer?.pickupHidden;
  const deliveryOff = !!customer?.deliveryHidden;
  const bothHidden = pickupOff && deliveryOff;
  useEffect(() => {
    if (!open || !sessionLoaded || bothHidden) return;
    if (fulfillment === "PICKUP" && pickupOff && !deliveryOff) { setFulfillment("DELIVERY"); setCartFulfillment("DELIVERY"); }
    else if (fulfillment === "DELIVERY" && deliveryOff && !pickupOff) { setFulfillment("PICKUP"); setCartFulfillment("PICKUP"); }
  }, [open, sessionLoaded, fulfillment, pickupOff, deliveryOff, bothHidden, setCartFulfillment]);

  // Login gate → /account with a return path that re-opens checkout after login
  // (only computed on the client, at gate-render time — never during SSR)
  const loginNextHref = useMemo(() => {
    if (typeof window === "undefined") return "/account";
    const u = new URL(window.location.href);
    u.searchParams.set("next", "checkout");
    const qs = u.searchParams.toString();
    return `/account?next=${encodeURIComponent(qs ? `${u.pathname}?${qs}` : u.pathname)}`;
  }, [open]);

  // totals under the chosen fulfillment mode (pickup = buyer's tier prices · delivery = fixed delivery rates)
  const t = useMemo(() => cartTotals(items, fulfillment), [items, fulfillment]);
  const chosenWh = warehouses.find((w) => w.id === pickupWh) ?? warehouses[0] ?? null;
  // the buyer's own post-login warehouse choice (dmk_wh cookie) — the cart never
  // asks which warehouse again, the picker at login already decided it
  const homeWhId = typeof document !== "undefined"
    ? (document.cookie.match(/(?:^|; )dmk_wh=([^;]+)/)?.[1] ?? "")
    : "";

  // WARNING AREA 2 — the buyer is confirming an order whose warehouse is in a
  // different area than their registered shop (Pune shop ordering from Kolhar
  // etc.). The first warning fired at warehouse selection; this one repeats it
  // right above the confirm button so it is impossible to miss.
  const confirmingWhId = fulfillment === "PICKUP" ? pickupWh : homeWhId;
  const whMismatch = !!(nearestWarehouse && confirmingWhId && confirmingWhId !== nearestWarehouse.id);
  const confirmingWhName = (() => {
    const w = warehouses.find((x) => x.id === confirmingWhId);
    return w ? `${w.name}${w.city ? ` (${w.city})` : ""}` : "your chosen warehouse";
  })();
  const whHomeName = nearestWarehouse?.name || nearestWarehouse?.city || "";

  const validateAddress = () => {
    const e: Record<string, string> = {};
    if (form.customerName.trim().length < 2) e.customerName = "Enter full name";
    if (!/^[6-9]\d{9}$/.test(form.phone)) e.phone = "Enter valid 10-digit mobile";
    if (form.email && !/^\S+@\S+\.\S+$/.test(form.email)) e.email = "Invalid email";
    if (fulfillment === "DELIVERY") {
      if (form.addressLine.trim().length < 6) e.addressLine = "Enter complete address";
      if (form.city.trim().length < 2) e.city = "Enter city";
      if (!/^\d{6}$/.test(form.pincode)) e.pincode = "6-digit pincode";
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const place = async () => {
    if (fulfillment === "PICKUP" && !pickupWh) {
      toast.error("Choose the warehouse you will pick up from");
      return;
    }
    setPlacing(true);
    try {
      const token = getCustomerToken();
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "content-type": "application/json", ...(token ? { "x-customer-token": token } : {}) },
        body: JSON.stringify({
          ...form,
          fulfillment,
          pickupWarehouseId: fulfillment === "PICKUP" ? pickupWh : "",
          salesman,
          waOptIn,
          couponCode,
          items: items.map((i) => ({ id: i.id, unitType: i.unitType, qty: i.qty })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        // PROFILE GATE — the server refuses orders until the profile is complete;
        // send the buyer to My Account where the checklist shows what's missing.
        if (data.code === "PROFILE_INCOMPLETE") {
          toast.error("Complete your profile first — My Account shows exactly what is missing", { duration: 5000 });
          onOpenChange(false);
          router.push("/account");
          return;
        }
        toast.error(data.error || "Failed to place order");
        return;
      }
      setResult({ invoiceNo: data.invoiceNo, grandTotal: 0, otp: data.otp, phone: form.phone });
      clearCart();
      setStep("done");
    } finally {
      setPlacing(false);
    }
  };

  const field = (key: keyof typeof form, label: string, placeholder: string, type = "text") => (
    <div>
      <label className="mb-1 block text-[11px] font-semibold text-gray-600">{label}</label>
      <input
        type={type}
        value={form[key]}
        onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
        placeholder={placeholder}
        className={`h-10 w-full rounded-lg border px-3 text-sm outline-none focus:border-yellow-400 ${errors[key] ? "border-red-400" : "border-gray-200"}`}
      />
      {errors[key] && <p className="mt-0.5 text-[10px] text-red-500">{errors[key]}</p>}
    </div>
  );

  const grand = Math.max(0, t.grandTotal - couponDisc);

  /* Order details block — line items + totals (shared by the pickup confirm step) */
  const orderDetails = (
    <div className="rounded-2xl border bg-white">
      <p className="border-b bg-gray-50 px-4 py-2.5 text-xs font-bold uppercase tracking-wide text-gray-600">
        Order Details · {t.totalLines} line{t.totalLines !== 1 ? "s" : ""} · {t.totalPieces} pcs
      </p>
      <div className="max-h-56 space-y-2 overflow-y-auto p-3">
        {items.map((i) => {
          const up = unitPriceFor(i, fulfillment);
          return (
            <div key={`${i.id}::${i.unitType}`} className="flex items-center gap-2.5">
              <Image src={i.image || "/dmk-logo.png"} alt={i.name} width={40} height={40} className="h-10 w-10 shrink-0 rounded-lg object-cover" unoptimized />
              <div className="min-w-0 flex-1">
                <p className="line-clamp-1 text-xs font-semibold text-gray-900">{i.name}</p>
                <p className="text-[10px] text-gray-500">{i.qty} × {formatINR(up)}</p>
              </div>
              <p className="text-xs font-black text-gray-900">{formatINR(Math.round(up * i.qty * 100) / 100)}</p>
            </div>
          );
        })}
      </div>
      <div className="space-y-1.5 border-t bg-gray-50 p-3 text-xs">
        {salesman && (
          <div className="flex justify-between text-gray-600"><span>Salesman</span><span className="font-semibold text-gray-900">{salesman}</span></div>
        )}
        <div className="flex justify-between text-gray-600"><span>Item total ({t.totalPieces} pcs)</span><span className="font-semibold">{formatINR(t.itemTotal)}</span></div>
        {t.slabPct > 0 && (
          <div className="flex justify-between text-emerald-600"><span>Slab discount ({t.slabTitle})</span><span className="font-semibold">− {formatINR(t.slabDisc)}</span></div>
        )}
        {couponDisc > 0 && (
          <div className="flex justify-between text-emerald-600"><span>Coupon ({couponCode})</span><span className="font-semibold">− {formatINR(couponDisc)}</span></div>
        )}
        <div className="flex justify-between text-gray-600"><span>Delivery</span><span className="font-semibold">{fulfillment === "PICKUP" ? "₹0 — collect from warehouse" : formatINR(t.deliveryFee)}</span></div>
        <div className="flex justify-between border-t pt-1.5 text-sm">
          <span className="font-bold">Total</span><span className="font-black">{formatINR(grand)}</span>
        </div>
      </div>
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) { setStep("mode"); setResult(null); } }}>
      <DialogContent className="max-h-[92vh] overflow-y-auto p-0 sm:max-w-lg">
        <div className="bg-black px-5 py-3">
          <p className="text-sm font-bold text-yellow-400">
            {step === "gate" ? "Login required"
              : step === "mode" ? "How would you like your order?"
              : step === "address" ? "Delivery details"
              : step === "pay" ? "Confirm your order"
              : "Order Confirmed"} · {step === "done" && result ? formatINR(result.grandTotal) : formatINR(grand)}
          </p>
          <p className="text-[10px] text-gray-400">
            {items.length} lines · {fulfillment === "PICKUP" ? "Warehouse pickup — your tier prices · no delivery fee" : "Delivery — fixed delivery rates"}
          </p>
        </div>

        {/* ── LOGIN GATE: guests may fill a cart, but orders need an account ── */}
        {step === "gate" && (
          <div className="space-y-4 p-6 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-yellow-100">
              <KeyRound className="h-7 w-7 text-yellow-600" />
            </div>
            <div>
              <p className="text-base font-black text-gray-900">Your cart is saved</p>
              <p className="mt-1 text-xs leading-relaxed text-gray-500">
                To place this order, login to your DMK Mart B2B account or create one — your pricing
                slab (retailer / semi-wholesaler / wholesaler / distributor) is applied automatically
                the moment you log in.
              </p>
            </div>
            <div className="space-y-2">
              {/* next=… chains the return: account page redirects back here with ?next=checkout,
                  and StoreChrome auto-reopens checkout once the session is confirmed */}
              <Link
                href={loginNextHref}
                className="block w-full rounded-xl bg-black py-3 text-sm font-bold uppercase tracking-wide text-yellow-400 hover:bg-gray-800"
              >
                Login / Create Account
              </Link>
              <button
                onClick={() => onOpenChange(false)}
                className="w-full rounded-xl border px-4 py-3 text-sm font-semibold text-gray-600 hover:bg-gray-50"
              >
                Keep browsing
              </button>
            </div>
            <p className="text-[10px] text-gray-400">Cart contents are kept on this device — they will be waiting when you return.</p>
          </div>
        )}

        {/* ── FULFILLMENT POPUP ── */}
        {step === "mode" && (
          <div className="space-y-3 p-5">
            {bothHidden ? (
              <div className="rounded-2xl border border-dashed border-gray-300 bg-gray-50 p-4 text-center">
                <p className="text-sm font-black text-gray-900">Pricing on request</p>
                <p className="mt-1 text-[11px] leading-snug text-gray-500">Pickup and delivery pricing are not shown on your account — contact us and we will take your order.</p>
              </div>
            ) : (
              <>
                {!pickupOff && (
                  <button
                    onClick={() => { setFulfillment("PICKUP"); setPickupWh(homeWhId || warehouses[0]?.id || ""); setCartFulfillment("PICKUP"); }}
                    className={`flex w-full items-start justify-between rounded-2xl border-2 p-4 text-left transition ${
                      fulfillment === "PICKUP" ? "border-yellow-400 bg-yellow-50" : "border-gray-200 hover:border-gray-300"
                    }`}
                  >
                    <span className="flex min-w-0 gap-3">
                      <Store className="mt-0.5 h-5 w-5 shrink-0 text-yellow-600" />
                      <span className="min-w-0">
                        <span className="block text-sm font-black text-gray-900">Pick up from warehouse</span>
                        <span className="block text-[11px] text-gray-500">Pack rates · no delivery fee · collect from your nearest warehouse</span>
                      </span>
                    </span>
                    {/* reserved 20px check slot — text geometry identical whether selected or not,
                        so the title/rates never reflow when the user toggles an option */}
                    <span className="flex h-5 w-5 shrink-0 items-center justify-start">
                      {fulfillment === "PICKUP" && <BadgeCheck className="h-5 w-5 text-yellow-500" />}
                    </span>
                  </button>
                )}
                {!deliveryOff && (
                  <button
                    onClick={() => { setFulfillment("DELIVERY"); setCartFulfillment("DELIVERY"); }}
                    className={`flex w-full items-start justify-between rounded-2xl border-2 p-4 text-left transition ${
                      fulfillment === "DELIVERY" ? "border-yellow-400 bg-yellow-50" : "border-gray-200 hover:border-gray-300"
                    }`}
                  >
                    <span className="flex min-w-0 gap-3">
                      <Truck className="mt-0.5 h-5 w-5 shrink-0 text-gray-600" />
                      <span className="min-w-0">
                        <span className="block text-sm font-black text-gray-900">Get it delivered</span>
                        <span className="block text-[11px] text-gray-500">Single piece prices · to your shop address · flat ₹250 delivery</span>
                      </span>
                    </span>
                    <span className="flex h-5 w-5 shrink-0 items-center justify-start">
                      {fulfillment === "DELIVERY" && <BadgeCheck className="h-5 w-5 text-yellow-500" />}
                    </span>
                  </button>
                )}

                {fulfillment === "PICKUP" && (
                  <div className="rounded-2xl border bg-white p-3">
                    <p className="mb-1.5 flex items-center gap-1 text-[11px] font-bold uppercase tracking-wide text-gray-500">
                      <MapPin className="h-3.5 w-3.5" /> Pickup point — your warehouse
                    </p>
                    {chosenWh ? (
                      <p className="flex items-center gap-1.5 text-sm font-bold text-gray-900">
                        <BadgeCheck className="h-4 w-4 shrink-0 text-yellow-500" /> {chosenWh.name}
                        {chosenWh.city && <span className="text-[11px] font-normal text-gray-400">· {chosenWh.city}</span>}
                      </p>
                    ) : (
                      <p className="text-xs text-gray-400">Loading your warehouse…</p>
                    )}
                    <p className="mt-1 text-[11px] leading-snug text-gray-400">
                      You picked this location at sign-in — the cart never asks again. Need a different one? Use “Change warehouse” in the account menu.
                    </p>
                  </div>
                )}

                <button
                  onClick={() => setStep(fulfillment === "PICKUP" ? "pay" : "address")}
                  className="w-full rounded-xl bg-black py-3 text-sm font-bold uppercase tracking-wide text-yellow-400 hover:bg-gray-800"
                >
                  Continue — {fulfillment === "PICKUP" ? "pack pickup rates" : "single piece delivery prices"}
                </button>
              </>
            )}
          </div>
        )}

        {/* ── DELIVERY ADDRESS ── */}
        {step === "address" && (
          <div className="space-y-3 p-5">
            {field("customerName", "Business / Contact name *", "e.g. Rajesh Traders")}
            {field("phone", "Mobile number *", "10-digit mobile", "tel")}
            {waOptIn && <p className="-mt-1 text-[10px] font-semibold text-emerald-600">✓ WhatsApp updates enabled for this number — you can opt out below.</p>}
            {field("email", "Email", "optional@example.com", "email")}
            {field("addressLine", "Delivery address *", "Shop no, street, landmark")}
            <div className="grid grid-cols-2 gap-3">
              {field("city", "City *", "City")}
              {field("pincode", "Pincode *", "6-digit pincode")}
            </div>
            {field("note", "Order note", "Any instructions (optional)")}
            <label className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
              <input type="checkbox" checked={waOptIn} onChange={(e) => setWaOptIn(e.target.checked)} className="mt-0.5 h-4 w-4 accent-emerald-600" />
              <span className="text-[11px] leading-relaxed text-gray-700">
                <b className="text-emerald-700">Get order updates on WhatsApp</b> — confirmation, dispatch &amp; delivery OTP on this mobile number. Free for you, faster than SMS.
              </span>
            </label>
            <button
              onClick={() => validateAddress() && setStep("pay")}
              className="w-full rounded-xl bg-black py-3 text-sm font-bold uppercase tracking-wide text-yellow-400 hover:bg-gray-800"
            >
              Continue
            </button>
          </div>
        )}

        {/* ── PICKUP: order details + confirm order ONLY (no payment options, no dispatch preference) ── */}
        {step === "pay" && fulfillment === "PICKUP" && (
          <div className="space-y-3 p-5">
            {whMismatch && (
              <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-[11px] leading-relaxed text-amber-800" role="alert">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <span>
                  <b>Location check:</b> you are ordering from <b>{confirmingWhName}</b>, but your shop is registered near <b>{whHomeName}</b>.
                  Products, prices and stock belong to the chosen warehouse — pickup or delivery will be arranged from there.
                </span>
              </div>
            )}
            <div className="rounded-xl border bg-gray-50 p-3 text-[11px] leading-relaxed text-gray-600">
              <b className="text-gray-900">Pickup from:</b>{" "}
              {chosenWh ? `${chosenWh.name}${chosenWh.city ? ` — ${chosenWh.city}` : ""}` : "loading…"}
              <br />Pack rates applied · <b>no delivery fee</b>. The DMK Mart team verifies stock at your warehouse right after you place the order.
            </div>
            {hydrated && orderDetails}
            <p className="-mt-1 text-center text-[10px] leading-relaxed text-gray-500">
              By placing this order you agree to our{" "}
              <a href="/page/terms-and-conditions" className="font-semibold text-gray-700 underline decoration-yellow-400 underline-offset-2 hover:text-black">Terms &amp; Conditions</a>,{" "}
              <a href="/page/refund-returns-policy" className="font-semibold text-gray-700 underline decoration-yellow-400 underline-offset-2 hover:text-black">Refund &amp; Returns</a>,{" "}
              <a href="/page/shipping-delivery-policy" className="font-semibold text-gray-700 underline decoration-yellow-400 underline-offset-2 hover:text-black">Shipping</a> and{" "}
              <a href="/page/privacy-policy" className="font-semibold text-gray-700 underline decoration-yellow-400 underline-offset-2 hover:text-black">Privacy Policy</a>.
            </p>
            <div className="flex gap-2">
              <button onClick={() => setStep("mode")} className="rounded-xl border px-4 py-3 text-sm font-semibold text-gray-600 hover:bg-gray-50">
                Back
              </button>
              <button
                onClick={place}
                disabled={placing || items.length === 0}
                className="flex-1 rounded-xl bg-black py-3 text-sm font-bold uppercase tracking-wide text-yellow-400 hover:bg-gray-800 disabled:opacity-50"
              >
                {placing ? "Placing order…" : `Confirm Order · ${formatINR(grand)}`}
              </button>
            </div>
          </div>
        )}

        {/* ── DELIVERY: order details + dispatch preference (no payment options) ── */}
        {step === "pay" && fulfillment === "DELIVERY" && (
          <div className="space-y-3 p-5">
            {whMismatch && (
              <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-[11px] leading-relaxed text-amber-800" role="alert">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <span>
                  <b>Location check:</b> you are ordering from <b>{confirmingWhName}</b>, but your shop is registered near <b>{whHomeName}</b>.
                  Products, prices and stock belong to the chosen warehouse — delivery will be dispatched from there.
                </span>
              </div>
            )}
            <div className="rounded-xl border bg-gray-50 p-3 text-[11px] leading-relaxed text-gray-600">
              <b className="text-gray-900">Deliver to:</b> {[form.addressLine, form.city, form.pincode].filter(Boolean).join(", ")}
              <br />Single piece prices applied · flat ₹250 delivery charge.
            </div>
            {hydrated && orderDetails}
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-gray-600">Dispatch preference</label>
              <select
                value={form.slot}
                onChange={(e) => setForm((f) => ({ ...f, slot: e.target.value }))}
                className="h-10 w-full rounded-lg border border-gray-200 px-3 text-sm outline-none focus:border-yellow-400"
              >
                {SLOTS.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </div>
            <p className="-mt-1 text-center text-[10px] leading-relaxed text-gray-500">
              By placing this order you agree to our{" "}
              <a href="/page/terms-and-conditions" className="font-semibold text-gray-700 underline decoration-yellow-400 underline-offset-2 hover:text-black">Terms &amp; Conditions</a>,{" "}
              <a href="/page/refund-returns-policy" className="font-semibold text-gray-700 underline decoration-yellow-400 underline-offset-2 hover:text-black">Refund &amp; Returns</a>,{" "}
              <a href="/page/shipping-delivery-policy" className="font-semibold text-gray-700 underline decoration-yellow-400 underline-offset-2 hover:text-black">Shipping</a> and{" "}
              <a href="/page/privacy-policy" className="font-semibold text-gray-700 underline decoration-yellow-400 underline-offset-2 hover:text-black">Privacy Policy</a>.
            </p>
            <div className="flex gap-2">
              <button onClick={() => setStep("address")} className="rounded-xl border px-4 py-3 text-sm font-semibold text-gray-600 hover:bg-gray-50">
                Back
              </button>
              <button
                onClick={place}
                disabled={placing || items.length === 0}
                className="flex-1 rounded-xl bg-black py-3 text-sm font-bold uppercase tracking-wide text-yellow-400 hover:bg-gray-800 disabled:opacity-50"
              >
                {placing ? "Placing order…" : "Place Order"}
              </button>
            </div>
          </div>
        )}

        {/* ── DONE ── order is PENDING until the admin confirms it — no bill amount shown yet ── */}
        {step === "done" && result && (
          <div className="space-y-4 p-6 text-center">
            <CheckCircle2 className="mx-auto h-14 w-14 text-emerald-500" />
            <div>
              <p className="text-lg font-black text-gray-900">Order {result.invoiceNo}</p>
              <p className="text-sm font-semibold text-orange-600">Pending confirmation</p>
              <p className="mt-1 text-xs leading-relaxed text-gray-500">
                {fulfillment === "PICKUP" ? "Warehouse pickup" : "Delivery"} · Your order total will be shown once the DMK Mart team
                confirms this order — you will get it on WhatsApp.
              </p>
            </div>
            <div className="mx-auto w-fit rounded-2xl border-2 border-dashed border-yellow-400 bg-yellow-50 px-6 py-4">
              <p className="flex items-center justify-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-gray-500">
                <KeyRound className="h-3.5 w-3.5" /> Delivery OTP
              </p>
              <p className="mt-1 text-3xl font-black tracking-[0.3em] text-black">{result.otp}</p>
              <p className="mt-1 text-[10px] text-gray-500">Printed on the estimate · Share only at handover</p>
            </div>
            <div className="flex gap-2">
              <a
                href={`https://wa.me/91${result.phone}?text=${encodeURIComponent(
                  `DMK Mart Order ${result.invoiceNo}\n${fulfillment === "PICKUP" ? "Pickup" : "Delivery"} · Status: Pending confirmation\nOTP: ${result.otp}\n\n— DMK Mart B2B`
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 py-3 text-sm font-bold text-white hover:bg-emerald-700"
              >
                <MessageCircle className="h-4 w-4" /> Send OTP on WhatsApp
              </a>
              <button
                onClick={() => { onOpenChange(false); setStep("mode"); setResult(null); }}
                className="rounded-xl border px-4 py-3 text-sm font-semibold text-gray-600 hover:bg-gray-50"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
