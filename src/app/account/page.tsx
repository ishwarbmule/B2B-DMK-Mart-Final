"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle, ArrowLeft, Building2, CheckCircle2, CircleAlert, Eye, EyeOff, KeyRound,
  LogOut, MapPin, Package, Pencil, ReceiptText, ShieldCheck, Truck, User,
} from "lucide-react";
import { toast } from "sonner";
import { StoreChrome } from "@/components/dmk/store-chrome";
import StoreLocationPicker, { type PickedLocation } from "@/components/store-map/store-location-picker";
import { StorePhotoManager, StorePhotoPicker, SIGNUP_MAX_PHOTOS } from "@/components/dmk/store-photos";
import { useHydrated } from "@/hooks/use-hydrated";
import { formatINR } from "@/lib/store";
import { clearCustomerToken, ensureGateCookie, resetGateSync, getCustomerToken, setCustomerToken } from "@/lib/customer-session";
import { useCustomerSession } from "@/lib/customer-client";
import { MAHARASHTRA_GROUPS } from "@/lib/maharashtra";
import { Checkbox } from "@/components/ui/checkbox";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { istDate } from "@/lib/ist";

type Customer = {
  id: string; name: string; shopName: string; phone: string; email: string;
  customerType: string; tier: string; status: string; city: string; gstin: string; pincode?: string; address?: string;
  orders: number; totalSpent: number;
  lat?: number | null; lng?: number | null; geoSource?: string;
  profileComplete?: boolean; missingProfile?: string[];
};

type NearestWarehouse = { id: string; name: string; city: string; address: string; phone: string } | null;

export type AccountOrder = {
  id: string; invoiceNo: string; grandTotal: number; status: string; createdAt: string; otp?: string;
  confirmedAt?: string | null; fulfillment?: string; pickupWarehouseName?: string;
  totalUnits?: number; items?: { id: string; name: string; image: string; qty: number; unitType: string; total: number }[];
};

type Identity = { identifier: string; kind: "phone" | "email"; masked: string; name: string; shopName: string };

type Step = "identify" | "password" | "otp" | "newpass" | "create" | "registered";

const TYPES = [
  { key: "RETAILER", label: "Retailer", hint: "Shop counter resale", icon: User },
  { key: "SEMI_WHOLESALE", label: "Semi-Wholesaler", hint: "Sub-distribution resale", icon: Package },
  { key: "WHOLESALE", label: "Wholesaler", hint: "Bulk resale", icon: Building2 },
  { key: "DISTRIBUTOR", label: "Distributor", hint: "Territory distribution", icon: Package },
];

const BTN_PRIMARY = "h-11 w-full rounded-full bg-black text-sm font-bold uppercase tracking-wide text-yellow-400 transition hover:bg-gray-900 disabled:cursor-not-allowed disabled:opacity-50";
const BTN_OUTLINE = "h-11 w-full rounded-full border border-gray-300 bg-white text-sm font-bold text-gray-800 transition hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50";
const INPUT = "h-11 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm outline-none transition focus:border-yellow-500 focus:ring-2 focus:ring-yellow-400/30";
const LABEL = "mb-1 block text-[13px] font-bold text-gray-900";
const LINK = "font-semibold text-yellow-700 underline-offset-2 hover:underline";

const emptyReg = { name: "", shopName: "", phone: "", email: "", password: "", confirm: "", customerType: "RETAILER", gstin: "", city: "", pincode: "" };
const emptyProfile = { name: "", shopName: "", email: "", gstin: "", address: "", city: "", pincode: "" };
// Store map — the pin the buyer drops at signup (sent with /api/auth/register).
const emptyLoc: PickedLocation | null = null;

export function orderStatusLabel(o: { status: string; shippingStatus?: string; confirmedAt?: string | null }): { label: string; cls: string } {
  if (o.status === "DELIVERED" || o.shippingStatus === "DELIVERED") return { label: "Delivered", cls: "bg-emerald-50 text-emerald-700" };
  if (o.status === "CONFIRMED") return { label: "Confirmed — preparing", cls: "bg-blue-50 text-blue-700" };
  if (o.status === "CANCELLED") return { label: "Cancelled", cls: "bg-red-50 text-red-600" };
  return { label: "Pending confirmation", cls: "bg-orange-50 text-orange-700" };
}

function AlertBox({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-[13px] leading-snug text-red-700" role="alert">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{children}</span>
    </div>
  );
}

function NoticeBox({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-[13px] leading-snug text-emerald-800" role="status">
      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{children}</span>
    </div>
  );
}

function Divider({ label }: { label: string }) {
  return (
    <div className="my-5 flex items-center gap-3 text-[11px] font-semibold uppercase tracking-wide text-gray-400">
      <span className="h-px flex-1 bg-gray-200" />
      {label}
      <span className="h-px flex-1 bg-gray-200" />
    </div>
  );
}

function AccountInner() {
  const hydrated = useHydrated();
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = searchParams.get("next");

  const [step, setStep] = useState<Step>("identify");
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [nearest, setNearest] = useState<NearestWarehouse>(null);
  const [orders, setOrders] = useState<AccountOrder[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // profile editor state
  const [editOpen, setEditOpen] = useState(false);
  const [profile, setProfile] = useState({ ...emptyProfile });
  const [savingProfile, setSavingProfile] = useState(false);

  // sign-in state
  const [idValue, setIdValue] = useState("");
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(true);

  // otp state
  const [otpPurpose, setOtpPurpose] = useState<"LOGIN" | "RESET">("LOGIN");
  const [code, setCode] = useState("");
  const [devOtp, setDevOtp] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const [resetToken, setResetToken] = useState("");
  const [newPwd, setNewPwd] = useState({ p: "", c: "" });

  // registration state
  const [reg, setReg] = useState(emptyReg);
  const [storeLoc, setStoreLoc] = useState<PickedLocation | null>(emptyLoc);
  const [regErrors, setRegErrors] = useState<Record<string, string>>({});
  // STORE PHOTOS — picked at signup; sent as multipart with the register call
  const [regPhotos, setRegPhotos] = useState<File[]>([]);

  // MY ACCOUNT store photos — saved Cloudinary URLs for the signed-in buyer
  const [storePhotos, setStorePhotos] = useState<string[]>([]);
  // PROFILE GATE — pinning the store location from the browser GPS
  const [pinning, setPinning] = useState(false);

  useEffect(() => {
    const token = getCustomerToken();
    if (token) loadMe(token);
  }, []);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const loadMe = async (token: string) => {
    try {
      const r = await fetch("/api/auth/me", { headers: { "x-customer-token": token } });
      // ONLY a 401 means the token is really dead — clearing on any error (a Neon
      // cold start 500, a network hiccup) threw away valid logins and forced
      // customers to sign in again (the "keeps asking to log in" bug)
      if (r.status === 401) return clearCustomerToken();
      if (!r.ok) return;
      const d = await r.json();
      if (d?.customer) {
        setCustomer(d.customer);
        setNearest(d.nearestWarehouse ?? null);
        setOrders(d.recentOrders ?? []);
        // STORE PHOTOS — /me returns the parsed Cloudinary URL array
        setStorePhotos(Array.isArray(d.customer.storePhotos) ? d.customer.storePhotos : []);
      } else if (r.status === 401) clearCustomerToken();
    } catch {
      /* network hiccup — keep the token, the next load retries */
    }
  };

  const finishLogin = async (token: string, shop: string) => {
    setCustomerToken(token, remember);
    useCustomerSession.getState().refresh(); // sync the global session store → header profile updates instantly
    // mint the httpOnly storefront-gate cookie too — otherwise the very next
    // page navigation (/account/orders, /choose-warehouse, home) bounced to /login
    await ensureGateCookie();
    await loadMe(token);
    toast.success(`Welcome back, ${shop}!`);
    if (next && next.startsWith("/")) router.push(next);
    router.refresh();
  };

  const logout = () => {
    // clear the gate cookies server-side, not just the localStorage token —
    // a stale dmk_sess/dmk_wh made the next visit half-logged-in
    fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    resetGateSync();
    clearCustomerToken();
    // reset the global session store too, so the header flips back to Login / Signup
    useCustomerSession.setState({ customer: null, nearestWarehouse: null, warehouses: [], loaded: true, loading: false });
    setCustomer(null);
    setOrders([]);
    setStep("identify");
    toast("Signed out of your B2B account");
    // FULL-PAGE navigation to /login — router.push could render a cached page
    // without the edge gate re-checking the (now cleared) session cookie
    window.location.href = "/login";
  };

  const openProfileEditor = () => {
    if (!customer) return;
    setProfile({
      name: customer.name ?? "", shopName: customer.shopName ?? "", email: customer.email ?? "",
      gstin: customer.gstin ?? "", address: customer.address ?? "", city: customer.city ?? "", pincode: customer.pincode ?? "",
    });
    setEditOpen(true);
  };

  const saveProfile = async () => {
    if (profile.pincode && !/^\d{6}$/.test(profile.pincode)) return toast.error("Pincode must be 6 digits");
    setSavingProfile(true);
    try {
      const token = getCustomerToken();
      const res = await fetch("/api/auth/me", {
        method: "PATCH", headers: { "content-type": "application/json", "x-customer-token": token ?? "" },
        body: JSON.stringify(profile),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error ?? "Could not save");
      setCustomer((c) => (c ? { ...c, ...d.customer } : c));
      useCustomerSession.getState().refresh();
      setEditOpen(false);
      toast.success("Account details saved");
      // location changed → reload the nearest warehouse card
      await loadMe(getCustomerToken() ?? "");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSavingProfile(false);
    }
  };

  /* ── PROFILE GATE — drop the store-location pin via browser GPS ── */
  const pinMyLocation = async () => {
    if (!navigator.geolocation) return toast.error("Your browser does not support location — type your shop address instead");
    setPinning(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const token = getCustomerToken();
          const res = await fetch("/api/auth/me", {
            method: "PATCH",
            headers: { "content-type": "application/json", "x-customer-token": token ?? "" },
            body: JSON.stringify({ lat: pos.coords.latitude, lng: pos.coords.longitude, geoSource: "GPS" }),
          });
          const d = await res.json();
          if (!res.ok) throw new Error(d.error ?? "Could not save location");
          setCustomer((c) => (c ? { ...c, lat: pos.coords.latitude, lng: pos.coords.longitude, geoSource: "GPS" } : c));
          useCustomerSession.getState().refresh();
          toast.success("Store location saved");
          await loadMe(getCustomerToken() ?? "");
        } catch (e) {
          toast.error(e instanceof Error ? e.message : "Location save failed");
        } finally {
          setPinning(false);
        }
      },
      () => { setPinning(false); toast.error("Location permission denied — allow location or update your address manually"); },
      { enableHighAccuracy: true, timeout: 12000 },
    );
  };

  /* ── step 1: identify account (mobile or email) ── */
  const doIdentify = async () => {
    if (!idValue.trim()) return setError("Enter your mobile number or email address.");
    setBusy(true); setError(null); setNotice(null);
    try {
      const res = await fetch("/api/auth/identify", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ identifier: idValue.trim() }),
      });
      const d = await res.json();
      if (!res.ok) {
        setError(d.error ?? "Something went wrong. Please try again.");
        return;
      }
      const id: Identity = { identifier: idValue.trim(), kind: d.kind, masked: d.masked, name: d.name, shopName: d.shopName };
      setIdentity(id);
      if (d.hasPassword) {
        setPassword("");
        setStep("password");
      } else {
        // Account exists but has no password (e.g. created offline) — go straight to OTP.
        toast.info("No password is set for this account. We sent you a login code.");
        await sendOtp("LOGIN", id.identifier);
      }
    } finally {
      setBusy(false);
    }
  };

  /* ── sign in with password ── */
  const doLogin = async () => {
    if (!password) return setError("Enter your password.");
    setBusy(true); setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ identifier: identity?.identifier ?? idValue.trim(), password }),
      });
      const d = await res.json();
      if (!res.ok) return setError(d.error ?? "Sign-in failed. Please try again.");
      await finishLogin(d.token, d.customer.shopName || d.customer.name);
    } finally {
      setBusy(false);
    }
  };

  /* ── OTP: send / resend ── */
  const sendOtp = async (purpose: "LOGIN" | "RESET", identifier?: string) => {
    const id = identifier ?? identity?.identifier ?? idValue.trim();
    if (!id) return setError("Enter your mobile number or email address first.");
    setBusy(true); setError(null); setNotice(null);
    try {
      const res = await fetch("/api/auth/otp/send", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ identifier: id, purpose }),
      });
      const d = await res.json();
      if (!res.ok) return setError(d.error ?? "Could not send the code. Please try again.");
      setOtpPurpose(purpose);
      setCode("");
      setDevOtp(d.devOtp ?? null);
      setCooldown(d.cooldownSec ?? 45);
      setStep("otp");
    } finally {
      setBusy(false);
    }
  };

  /* ── OTP: verify (login or reset grant) ── */
  const doVerify = async () => {
    if (!/^\d{6}$/.test(code)) return setError("Enter the 6-digit code to continue.");
    setBusy(true); setError(null);
    try {
      const res = await fetch("/api/auth/otp/verify", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ identifier: identity?.identifier ?? idValue.trim(), code, purpose: otpPurpose }),
      });
      const d = await res.json();
      if (!res.ok) return setError(d.error ?? "That code is invalid or has expired.");
      if (otpPurpose === "RESET") {
        setResetToken(d.resetToken);
        setNewPwd({ p: "", c: "" });
        setStep("newpass");
      } else {
        await finishLogin(d.token, identity?.shopName || identity?.name || "there");
      }
    } finally {
      setBusy(false);
    }
  };

  // auto-submit when the 6th digit lands (Flipkart-style)
  useEffect(() => {
    if (step === "otp" && code.length === 6 && !busy) doVerify();
  }, [code]);

  /* ── set new password after OTP reset ── */
  const doNewPassword = async () => {
    if (newPwd.p.length < 6) return setError("Passwords must be at least 6 characters.");
    if (newPwd.p !== newPwd.c) return setError("The two passwords do not match.");
    setBusy(true); setError(null);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ resetToken, password: newPwd.p }),
      });
      const d = await res.json();
      if (!res.ok) return setError(d.error ?? "Could not update password. Please try again.");
      toast.success("Password updated");
      setNotice("Password updated. Sign in with your new password.");
      setPassword("");
      setStep("password");
    } finally {
      setBusy(false);
    }
  };

  /* ── registration ── */
  const doRegister = async () => {
    const e: Record<string, string> = {};
    if (reg.shopName.trim().length < 2) e.shopName = "Enter your business / shop name";
    if (reg.name.trim().length < 2) e.name = "Enter the contact person name";
    if (!/^[6-9]\d{9}$/.test(reg.phone.trim())) e.phone = "Enter a valid 10-digit Indian mobile number";
    if (reg.email && !/^\S+@\S+\.\S+$/.test(reg.email)) e.email = "Enter a valid email address";
    if (reg.city.trim().length < 2) e.city = "Enter your city (delivery location)";
    if (!/^\d{6}$/.test(reg.pincode.trim())) e.pincode = "Enter the 6-digit pincode of your location";
    if (reg.password.length < 6) e.password = "Use at least 6 characters";
    if (reg.password !== reg.confirm) e.confirm = "The two passwords do not match";
    if (!storeLoc) e.storeLoc = "Set your store location on the map — it places your shop on the DMK Mart store map";
    setRegErrors(e);
    if (Object.keys(e).length > 0) return;
    setBusy(true); setError(null);
    try {
      const { confirm: _c, ...payload } = reg;
      let res: Response;
      if (regPhotos.length > 0) {
        // photos attached → multipart (fields + files in one call, uploaded to Cloudinary server-side)
        const fd = new FormData();
        for (const [k, v] of Object.entries({ ...payload, phone: reg.phone.trim(), email: reg.email.trim(), lat: String(storeLoc!.lat), lng: String(storeLoc!.lng), geoSource: storeLoc!.source })) fd.append(k, String(v));
        for (const f of regPhotos) fd.append("photos", f);
        res = await fetch("/api/auth/register", { method: "POST", body: fd });
      } else {
        res = await fetch("/api/auth/register", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ ...payload, phone: reg.phone.trim(), email: reg.email.trim(), lat: storeLoc!.lat, lng: storeLoc!.lng, geoSource: storeLoc!.source }),
        });
      }
      const d = await res.json();
      if (!res.ok) return setError(d.error ?? "Registration failed. Please try again.");
      if (d.warning) toast.warning(d.warning);
      setReg(emptyReg);
      setStoreLoc(emptyLoc);
      setRegPhotos([]);
      setRegErrors({});
      setStep("registered");
    } finally {
      setBusy(false);
    }
  };

  const goTo = (s: Step) => {
    setError(null);
    setNotice(null);
    setStep(s);
  };

  const maskedDest = identity ? `${identity.masked}` : idValue;

  return (
    <StoreChrome>
      <div className="min-h-[70vh] bg-[#f7f8f8] py-8 md:py-12">
        <div className="mx-auto w-full max-w-[420px] px-3">
          {/* brand mark */}
          <div className="mb-6 flex flex-col items-center">
            <div className="flex h-12 items-center gap-2 rounded-xl bg-black px-5 shadow-sm">
              <span className="text-lg font-black tracking-tight text-white">DMK MART</span>
              <span className="rounded bg-yellow-400 px-1.5 py-0.5 text-[10px] font-black text-black">B2B</span>
            </div>
            <p className="mt-2 text-center text-[11px] text-gray-500">Plastics &amp; appliances for retailers, wholesalers &amp; distributors</p>
          </div>

          {!hydrated ? null : customer ? (
            /* ─────────────── MY ACCOUNT (signed in) ─────────────── */
            <div className="space-y-5">
              <div className="flex items-center justify-between rounded-2xl border bg-white p-5">
                <div className="min-w-0">
                  <p className="text-xs font-bold uppercase tracking-wide text-yellow-600">{customer.customerType}{customer.status === "APPROVED" ? " · Verified" : ""}</p>
                  <h1 className="truncate text-xl font-black text-gray-900">{customer.shopName || customer.name}</h1>
                  <p className="text-xs text-gray-500">{customer.phone} · {customer.city || "—"}</p>
                </div>
                <div className="flex shrink-0 flex-col gap-2">
                  <button onClick={openProfileEditor} className="flex items-center gap-1.5 rounded-lg bg-black px-3 py-2 text-xs font-bold text-yellow-400 hover:bg-gray-800">
                    <Pencil className="h-3.5 w-3.5" /> Edit
                  </button>
                  <button onClick={logout} className="flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-bold text-gray-600 hover:bg-gray-50">
                    <LogOut className="h-3.5 w-3.5" /> Logout
                  </button>
                </div>
              </div>

              {customer.status !== "APPROVED" && (
                <div className="flex items-start gap-2.5 rounded-2xl border border-orange-200 bg-orange-50 p-4 text-sm text-orange-800">
                  <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0" />
                  <div>
                    <p className="font-bold">Account pending approval</p>
                    <p className="text-xs">Your account is under verification by the DMK Mart team. You will receive a WhatsApp message the moment it is approved.</p>
                  </div>
                </div>
              )}

              {/* PROFILE COMPLETION CHECKLIST — buying unlocks only when everything
                  below is done (owner rule). Missing items link straight to the fix. */}
              {customer.profileComplete === false && (customer.missingProfile?.length ?? 0) > 0 && (
                <div className="rounded-2xl border-2 border-dashed border-yellow-500 bg-yellow-50 p-4">
                  <p className="flex items-center gap-2 text-sm font-black text-gray-900">
                    <CircleAlert className="h-4 w-4 text-yellow-600" />
                    Complete your profile to start buying
                  </p>
                  <p className="mt-1 text-[11px] text-gray-600">
                    Ordering is locked until every item below is done — it helps our team verify your business and serve you faster.
                  </p>
                  <ul className="mt-2.5 space-y-1.5">
                    {customer.missingProfile!.map((m) => {
                      // API contract is label strings; tolerate {key,label} objects so a
                      // shape drift can never crash the whole route again (React throws
                      // "Objects are not valid as a React child" on raw objects).
                      const label = typeof m === "string" ? m : (m as { label?: unknown })?.label != null ? String((m as { label: unknown }).label) : String(m);
                      return (
                      <li key={label} className="flex items-center gap-2 rounded-lg bg-white px-3 py-2 text-[12px] font-semibold text-gray-800">
                        <span className="h-2 w-2 shrink-0 rounded-full bg-red-500" />
                        {label}
                        {(label === "Owner name" || label === "Shop / firm name" || label === "Email address" || label === "GSTIN" || label === "Shop address" || label === "City" || label === "6-digit pincode") && (
                          <button onClick={openProfileEditor} className="ml-auto text-[11px] font-bold text-yellow-700 hover:underline">Fix now</button>
                        )}
                        {label === "At least 1 store photo" && (
                          <span className="ml-auto text-[11px] font-bold text-yellow-700">add below ↓</span>
                        )}
                        {label === "Store location pin" && (
                          <button onClick={pinMyLocation} disabled={pinning} className="ml-auto text-[11px] font-bold text-yellow-700 hover:underline disabled:opacity-50">
                            {pinning ? "Pinning…" : "Use my location"}
                          </button>
                        )}
                      </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {/* quick nav */}
              <div className="grid grid-cols-2 gap-3">
                <Link href="/account/orders" className="group flex items-center gap-3 rounded-2xl border bg-white p-4 transition hover:border-yellow-400 hover:bg-yellow-50/40">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-black"><Package className="h-5 w-5 text-yellow-400" /></span>
                  <span>
                    <span className="block text-sm font-black text-gray-900">My Orders</span>
                    <span className="block text-[11px] text-gray-500">Track every order &amp; estimate</span>
                  </span>
                </Link>
                <button onClick={openProfileEditor} className="group flex items-center gap-3 rounded-2xl border bg-white p-4 text-left transition hover:border-yellow-400 hover:bg-yellow-50/40">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-black"><User className="h-5 w-5 text-yellow-400" /></span>
                  <span>
                    <span className="block text-sm font-black text-gray-900">Account Details</span>
                    <span className="block text-[11px] text-gray-500">Business info &amp; location</span>
                  </span>
                </button>
              </div>

              {/* stats — orders & lifetime value (price tier hidden: the owner does not
                  want the raw tier box in customer accounts) */}
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-2xl border bg-white p-4 text-center">
                  <p className="text-xl font-black text-gray-900">{customer.orders}</p>
                  <p className="text-[10px] uppercase tracking-wide text-gray-400">Orders</p>
                </div>
                <div className="rounded-2xl border bg-white p-4 text-center">
                  <p className="text-xl font-black text-gray-900">{formatINR(customer.totalSpent)}</p>
                  <p className="text-[10px] uppercase tracking-wide text-gray-400">Lifetime value</p>
                </div>
              </div>

              {/* location / warehouse card */}
              <div className="overflow-hidden rounded-2xl border bg-white">
                <p className="flex items-center gap-1.5 border-b bg-gray-50 px-4 py-2.5 text-xs font-bold uppercase tracking-wide text-gray-600">
                  <MapPin className="h-3.5 w-3.5 text-yellow-600" /> Your Location &amp; Warehouse
                </p>
                <div className="p-4">
                  {nearest ? (
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-black text-gray-900">{nearest.name}</p>
                        <p className="text-[11px] text-gray-500">{nearest.address || nearest.city}</p>
                        <p className="mt-1 text-[11px] font-semibold text-emerald-700">
                          Products shown on the site are stocked at this warehouse for you
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-1 text-[10px] font-bold text-emerald-700">NEAREST</span>
                    </div>
                  ) : (
                    <p className="text-xs text-gray-500">Add your city &amp; pincode so we can serve your nearest godown.</p>
                  )}
                  <p className="mt-2 text-[11px] text-gray-400">
                    Saved location: {customer.city || "no city"} {customer.pincode ? `· ${customer.pincode}` : ""} —{" "}
                    <button onClick={openProfileEditor} className="font-bold text-yellow-700 hover:underline">update location</button>
                    {" · "}
                    <button onClick={pinMyLocation} disabled={pinning} className="font-bold text-yellow-700 hover:underline disabled:opacity-50">
                      {pinning ? "pinning…" : "pin my shop on the map"}
                    </button>
                  </p>
                </div>
              </div>

              {/* STORE PHOTOS — the buyer manages photos of their shop (Cloudinary) */}
              <div className="overflow-hidden rounded-2xl border bg-white">
                <div className="flex items-center justify-between border-b bg-gray-50 px-4 py-2.5">
                  <p className="text-xs font-bold uppercase tracking-wide text-gray-600">Store Photos</p>
                  <span className="text-[10px] font-bold text-gray-400">{storePhotos.length}/12</span>
                </div>
                <div className="p-4">
                  <StorePhotoManager
                    photos={storePhotos}
                    emptyHint="Add clear photos of your shop — it helps our team verify your business and serve you faster."
                    upload={async (file) => {
                      const token = getCustomerToken();
                      const fd = new FormData();
                      fd.append("photos", file);
                      const r = await fetch("/api/account/store-photos", { method: "POST", body: fd, headers: token ? { "x-customer-token": token } : undefined });
                      const d = await r.json();
                      if (!r.ok) throw new Error(d.error || "Upload failed");
                      setStorePhotos(d.photos ?? []);
                      return d.photos?.[d.photos.length - 1] ?? "";
                    }}
                    remove={async (url) => {
                      const token = getCustomerToken();
                      const r = await fetch("/api/account/store-photos", {
                        method: "DELETE", headers: { "content-type": "application/json", ...(token ? { "x-customer-token": token } : {}) },
                        body: JSON.stringify({ url }),
                      });
                      const d = await r.json();
                      if (!r.ok) throw new Error(d.error || "Remove failed");
                      setStorePhotos(d.photos ?? []);
                    }}
                  />
                </div>
              </div>

              {/* recent orders preview */}
              <div id="recent-orders" className="overflow-hidden rounded-2xl border bg-white">
                <div className="flex items-center justify-between border-b bg-gray-50 px-4 py-2.5">
                  <p className="text-xs font-bold uppercase tracking-wide text-gray-600">Recent Orders</p>
                  <Link href="/account/orders" className="text-[11px] font-bold text-yellow-700 hover:underline">View all →</Link>
                </div>
                {orders.length === 0 ? (
                  <p className="p-6 text-center text-xs text-gray-400">No orders yet — <Link href="/catalog" className="font-bold text-yellow-600">start ordering →</Link></p>
                ) : (
                  <table className="w-full text-xs">
                    <tbody>
                      {orders.slice(0, 5).map((o) => {
                        const st = orderStatusLabel(o);
                        return (
                          <tr key={o.id} className="border-b last:border-0">
                            <td className="px-4 py-2.5 font-bold text-gray-900">{o.invoiceNo}</td>
                            <td className="px-4 py-2.5 text-gray-500">{istDate(o.createdAt)}</td>
                            <td className="px-4 py-2.5 font-black">{o.confirmedAt ? formatINR(o.grandTotal) : <span className="text-[10px] font-bold text-orange-600">Total after confirmation</span>}</td>
                            <td className="px-4 py-2.5">
                              <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${st.cls}`}>{st.label}</span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>

              {/* profile editor */}
              {editOpen && (
                <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={() => setEditOpen(false)}>
                  <div className="max-h-[88vh] w-full max-w-[460px] overflow-y-auto rounded-t-2xl bg-white p-5 sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
                    <div className="mb-3 flex items-center justify-between">
                      <p className="text-base font-black text-gray-900">Account Details</p>
                      <button onClick={() => setEditOpen(false)} aria-label="Close" className="rounded-lg border px-2 py-1 text-xs font-bold text-gray-500">✕</button>
                    </div>
                    {([
                      ["shopName", "Business / shop name", "text"],
                      ["name", "Contact person name", "text"],
                      ["email", "Email", "email"],
                      ["gstin", "GSTIN (optional)", "text"],
                      ["address", "Address", "text"],
                    ] as const).map(([key, label, type]) => (
                      <div key={key} className="mb-2.5">
                        <label className={LABEL} htmlFor={`pf-${key}`}>{label}</label>
                        <input id={`pf-${key}`} type={type} value={profile[key]} onChange={(e) => setProfile((f) => ({ ...f, [key]: e.target.value }))} className={INPUT} />
                      </div>
                    ))}
                    <div className="mb-2.5 grid grid-cols-2 gap-2">
                      <div>
                        <label className={LABEL} htmlFor="pf-city">City</label>
                        <select id="pf-city" value={profile.city} onChange={(e) => setProfile((f) => ({ ...f, city: e.target.value }))} className={INPUT}>
                          <option value="">Select your city / town</option>
                          {MAHARASHTRA_GROUPS.map((g) => (
                            <optgroup key={g.label} label={g.label}>
                              {g.locations.map((c) => <option key={c} value={c}>{c}</option>)}
                            </optgroup>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className={LABEL} htmlFor="pf-pincode">Pincode</label>
                        <input id="pf-pincode" value={profile.pincode} onChange={(e) => setProfile((f) => ({ ...f, pincode: e.target.value.replace(/\D/g, "").slice(0, 6) }))} inputMode="numeric" className={INPUT} />
                      </div>
                    </div>
                    <p className="mb-3 text-[11px] leading-relaxed text-gray-400">Your city &amp; pincode decide the nearest DMK Mart warehouse whose stock is shown to you.</p>
                    <button onClick={saveProfile} disabled={savingProfile} className={`${BTN_PRIMARY}`}>
                      {savingProfile ? "Saving…" : "Save details"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* ─────────────── AUTH CARD ─────────────── */
            <div className="rounded-2xl border bg-white p-6 shadow-sm">
              {step === "identify" && (
                <>
                  <h1 className="text-2xl font-black text-gray-900">Sign in</h1>
                  <p className="mb-4 mt-1 text-[13px] text-gray-500">Use your registered mobile number or email</p>
                  {error && <div className="mb-3"><AlertBox>{error}{error.includes("couldn't find") && <> <button onClick={() => goTo("create")} className={LINK}>Create your B2B account →</button></>}</AlertBox></div>}
                  {notice && <div className="mb-3"><NoticeBox>{notice}</NoticeBox></div>}
                  <label className={LABEL} htmlFor="identifier">Mobile number or email</label>
                  <input
                    id="identifier"
                    value={idValue}
                    onChange={(e) => setIdValue(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && !busy && doIdentify()}
                    placeholder="10-digit mobile or email"
                    inputMode="text"
                    autoComplete="username"
                    className={INPUT}
                  />
                  <button onClick={doIdentify} disabled={busy} className={`${BTN_PRIMARY} mt-4`}>
                    {busy ? "Checking…" : "Continue"}
                  </button>
                  <p className="mt-4 text-[12px] leading-relaxed text-gray-500">
                    By continuing, you agree to DMK Mart B2B&apos;s{" "}
                    <Link href="/page/terms-and-conditions" className={LINK}>Conditions of Use</Link> and{" "}
                    <Link href="/page/privacy-policy" className={LINK}>Privacy Notice</Link>.
                  </p>
                  <Divider label="New to DMK Mart?" />
                  <button onClick={() => goTo("create")} className={BTN_OUTLINE}>Create your B2B account</button>
                </>
              )}

              {step === "password" && (
                <>
                  <button onClick={() => goTo("identify")} className="mb-3 flex items-center gap-1 text-xs font-bold text-yellow-700 hover:underline">
                    <ArrowLeft className="h-3.5 w-3.5" /> Back
                  </button>
                  <h1 className="text-2xl font-black text-gray-900">Welcome back</h1>
                  <p className="mb-3 mt-1 text-[13px] text-gray-500">Hello, {identity?.shopName || identity?.name || "there"} — sign in to continue ordering.</p>
                  <div className="mb-4 flex items-center justify-between rounded-lg bg-gray-100 px-3 py-2 text-xs">
                    <span className="font-semibold text-gray-700">{identity?.masked}</span>
                    <button onClick={() => goTo("identify")} className={LINK}>Change</button>
                  </div>
                  {error && <div className="mb-3"><AlertBox>{error}</AlertBox></div>}
                  {notice && <div className="mb-3"><NoticeBox>{notice}</NoticeBox></div>}
                  <label className={LABEL} htmlFor="password">Password</label>
                  <div className="relative">
                    <input
                      id="password"
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && !busy && doLogin()}
                      placeholder="Enter your password"
                      autoComplete="current-password"
                      className={`${INPUT} pr-10`}
                    />
                    <button type="button" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? "Hide password" : "Show password"} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                  <button onClick={() => sendOtp("RESET")} className={`mt-2 block text-[13px] ${LINK}`}>Forgot your password?</button>
                  <div className="mt-4 flex items-center gap-2">
                    <Checkbox id="remember" checked={remember} onCheckedChange={(v) => setRemember(v === true)} className="data-[state=checked]:border-black data-[state=checked]:bg-black" />
                    <label htmlFor="remember" className="cursor-pointer text-[13px] text-gray-700">Keep me signed in</label>
                  </div>
                  <button onClick={doLogin} disabled={busy} className={`${BTN_PRIMARY} mt-4`}>
                    {busy ? "Signing in…" : "Sign in"}
                  </button>
                  <Divider label="or" />
                  <button onClick={() => sendOtp("LOGIN")} disabled={busy} className={BTN_OUTLINE}>
                    <span className="flex items-center justify-center gap-2"><KeyRound className="h-4 w-4" /> Login with OTP</span>
                  </button>
                </>
              )}

              {step === "otp" && (
                <>
                  <button onClick={() => goTo(otpPurpose === "RESET" ? "password" : "identify")} className="mb-3 flex items-center gap-1 text-xs font-bold text-yellow-700 hover:underline">
                    <ArrowLeft className="h-3.5 w-3.5" /> Back
                  </button>
                  <h1 className="text-2xl font-black text-gray-900">Verify code</h1>
                  <p className="mb-4 mt-1 text-[13px] text-gray-500">
                    We sent a 6-digit code to <span className="font-bold text-gray-900">{maskedDest}</span>.{" "}
                    <button onClick={() => goTo(otpPurpose === "RESET" ? "password" : "identify")} className={LINK}>Change</button>
                  </p>
                  {error && <div className="mb-3"><AlertBox>{error}</AlertBox></div>}
                  {devOtp && (
                    <div className="mb-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-[13px] text-amber-800" role="status">
                      <KeyRound className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>Demo mode — the SMS gateway is not connected yet, so your code is shown here: <span className="font-black tracking-widest">{devOtp}</span></span>
                    </div>
                  )}
                  <div className="flex justify-center">
                    <InputOTP maxLength={6} value={code} onChange={setCode} disabled={busy}>
                      <InputOTPGroup>
                        <InputOTPSlot index={0} />
                        <InputOTPSlot index={1} />
                        <InputOTPSlot index={2} />
                        <InputOTPSlot index={3} />
                        <InputOTPSlot index={4} />
                        <InputOTPSlot index={5} />
                      </InputOTPGroup>
                    </InputOTP>
                  </div>
                  <button onClick={doVerify} disabled={busy || code.length < 6} className={`${BTN_PRIMARY} mt-5`}>
                    {busy ? "Verifying…" : otpPurpose === "RESET" ? "Verify code" : "Verify & sign in"}
                  </button>
                  <p className="mt-4 text-center text-[13px] text-gray-500">
                    {cooldown > 0 ? (
                      <>Resend code in <span className="font-bold text-gray-900">{cooldown}s</span></>
                    ) : (
                      <>Did not get it? <button onClick={() => sendOtp(otpPurpose)} className={LINK}>Resend code</button></>
                    )}
                  </p>
                </>
              )}

              {step === "newpass" && (
                <>
                  <button onClick={() => goTo("password")} className="mb-3 flex items-center gap-1 text-xs font-bold text-yellow-700 hover:underline">
                    <ArrowLeft className="h-3.5 w-3.5" /> Back
                  </button>
                  <h1 className="text-2xl font-black text-gray-900">Set a new password</h1>
                  <p className="mb-4 mt-1 text-[13px] text-gray-500">Identity verified for {maskedDest}. Choose a new password for your B2B account.</p>
                  {error && <div className="mb-3"><AlertBox>{error}</AlertBox></div>}
                  <label className={LABEL} htmlFor="new-password">New password</label>
                  <input id="new-password" type="password" value={newPwd.p} onChange={(e) => setNewPwd((f) => ({ ...f, p: e.target.value }))} placeholder="At least 6 characters" autoComplete="new-password" className={INPUT} />
                  <label className={`${LABEL} mt-3`} htmlFor="confirm-password">Re-enter password</label>
                  <input id="confirm-password" type="password" value={newPwd.c} onChange={(e) => setNewPwd((f) => ({ ...f, c: e.target.value }))} placeholder="Re-enter new password" autoComplete="new-password" onKeyDown={(e) => e.key === "Enter" && !busy && doNewPassword()} className={INPUT} />
                  <button onClick={doNewPassword} disabled={busy} className={`${BTN_PRIMARY} mt-4`}>
                    {busy ? "Saving…" : "Save & sign in"}
                  </button>
                </>
              )}

              {step === "create" && (
                <>
                  <button onClick={() => goTo("identify")} className="mb-3 flex items-center gap-1 text-xs font-bold text-yellow-700 hover:underline">
                    <ArrowLeft className="h-3.5 w-3.5" /> Back to sign in
                  </button>
                  <h1 className="text-2xl font-black text-gray-900">Create B2B account</h1>
                  <p className="mb-4 mt-1 text-[13px] text-gray-500">Tell us about your business — our team verifies every buyer before the account opens.</p>
                  {error && <div className="mb-3"><AlertBox>{error}</AlertBox></div>}
                  <label className={LABEL}>Business type</label>
                  <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {TYPES.map((t) => (
                      <button
                        key={t.key}
                        onClick={() => setReg((f) => ({ ...f, customerType: t.key }))}
                        className={`rounded-xl border-2 p-2.5 text-center transition ${reg.customerType === t.key ? "border-yellow-500 bg-yellow-50" : "border-gray-200 hover:border-gray-300"}`}
                      >
                        <t.icon className="mx-auto h-5 w-5 text-gray-700" />
                        <p className="mt-1 text-[11px] font-black">{t.label}</p>
                        <p className="text-[9px] leading-tight text-gray-400">{t.hint}</p>
                      </button>
                    ))}
                  </div>
                  {([
                    ["shopName", "Business / shop name *", "text", "e.g. Sri Ganesh Traders"],
                    ["name", "Contact person name *", "text", "Full name"],
                    ["phone", "Mobile number *", "tel", "10-digit mobile"],
                    ["email", "Email (optional)", "email", "you@business.com"],
                    ["password", "Password * (min 6 chars)", "password", "Create a password"],
                    ["confirm", "Re-enter password *", "password", "Re-enter password"],
                  ] as const).map(([key, label, type, ph]) => (
                    <div key={key} className="mb-2.5">
                      <label className={LABEL} htmlFor={`reg-${key}`}>{label}</label>
                      <input
                        id={`reg-${key}`}
                        type={type}
                        value={reg[key]}
                        onChange={(e) => setReg((f) => ({ ...f, [key]: e.target.value }))}
                        placeholder={ph}
                        autoComplete={key === "phone" ? "tel" : key === "password" ? "new-password" : "off"}
                        className={regErrors[key] ? INPUT.replace("border-gray-300", "border-red-400") : INPUT}
                      />
                      {regErrors[key] && <p className="mt-0.5 text-[11px] text-red-500">{regErrors[key]}</p>}
                    </div>
                  ))}
                  <div className="mb-2.5 grid grid-cols-2 gap-2">
                    <div>
                      <label className={LABEL} htmlFor="reg-city">City / Town *</label>
                      <select id="reg-city" value={reg.city} onChange={(e) => setReg((f) => ({ ...f, city: e.target.value }))} className={regErrors.city ? INPUT.replace("border-gray-300", "border-red-400") : INPUT}>
                        <option value="">Select your city / town</option>
                        {MAHARASHTRA_GROUPS.map((g) => (
                          <optgroup key={g.label} label={`${g.label} — ${g.hint}`}>
                            {g.locations.map((c) => <option key={c} value={c}>{c}</option>)}
                          </optgroup>
                        ))}
                      </select>
                      {regErrors.city && <p className="mt-0.5 text-[11px] text-red-500">{regErrors.city}</p>}
                    </div>
                    <div>
                      <label className={LABEL} htmlFor="reg-pincode">Pincode (location) *</label>
                      <input id="reg-pincode" value={reg.pincode} onChange={(e) => setReg((f) => ({ ...f, pincode: e.target.value.replace(/\D/g, "").slice(0, 6) }))} placeholder="e.g. 413809" inputMode="numeric" className={regErrors.pincode ? INPUT.replace("border-gray-300", "border-red-400") : INPUT} />
                      {regErrors.pincode && <p className="mt-0.5 text-[11px] text-red-500">{regErrors.pincode}</p>}
                    </div>
                  </div>
                  <p className="mb-2.5 text-[11px] leading-relaxed text-gray-400">Your city + pincode decide your nearest DMK Mart warehouse — after login the site shows the products stocked there for you.</p>

                  {/* Store map — pin your shop so it appears on the DMK Mart store map */}
                  <div className="mb-1 mt-3 flex items-center gap-1.5">
                    <MapPin className="h-4 w-4 text-yellow-600" />
                    <label className={`${LABEL} mb-0`}>Set your store location on map *</label>
                  </div>
                  <p className="mb-2 text-[11px] leading-relaxed text-gray-400">Tap the exact spot of your shop — it shows your store on the DMK Mart map for faster deliveries and visits.</p>
                  <StoreLocationPicker
                    lat={storeLoc?.lat ?? null}
                    lng={storeLoc?.lng ?? null}
                    onChange={(loc) => setStoreLoc(loc)}
                    autoQuery={`${reg.pincode} ${reg.city}`.trim()}
                    fitKey={step === "create" ? 1 : 0}
                  />
                  {regErrors.storeLoc && <p className="mt-0.5 text-[11px] text-red-500">{regErrors.storeLoc}</p>}

                  {/* Store photos — uploaded to DMK Mart's Cloudinary with the signup */}
                  <StorePhotoPicker files={regPhotos} onChange={setRegPhotos} max={SIGNUP_MAX_PHOTOS} />

                  <button onClick={doRegister} disabled={busy} className={`${BTN_PRIMARY} mt-3`}>
                    {busy ? "Creating…" : "Create account"}
                  </button>
                  <p className="mt-3 text-center text-[11px] text-gray-400">Every B2B account is verified by the DMK Mart team before it opens. No pricing is shown at signup — your price tier is assigned privately at approval.</p>
                </>
              )}

              {step === "registered" && (
                <>
                  <div className="mb-4 flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                    <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-600" />
                    <div>
                      <h1 className="text-lg font-black text-emerald-900">Account created!</h1>
                      <p className="mt-1 text-[13px] leading-relaxed text-emerald-800">
                        What happens next: our team verifies your business details, usually within 1 working day.
                        Your account opens as soon as it is approved — you will get a WhatsApp message from us the moment it is ready.
                      </p>
                    </div>
                  </div>
                  <ul className="mb-5 space-y-2 text-[13px] text-gray-600">
                    <li className="flex gap-2"><CheckCircle2 className="h-4 w-4 shrink-0 text-yellow-600" /> Sign in with your mobile number and password</li>
                    <li className="flex gap-2"><CheckCircle2 className="h-4 w-4 shrink-0 text-yellow-600" /> Add products to cart and place your first order</li>
                    <li className="flex gap-2"><CheckCircle2 className="h-4 w-4 shrink-0 text-yellow-600" /> Track orders and delivery OTP from this account page</li>
                  </ul>
                  <button onClick={() => goTo("identify")} className={BTN_PRIMARY}>Continue to sign in</button>
                </>
              )}
            </div>
          )}

          {/* reassurance strip */}
          {hydrated && !customer && (
            <div className="mt-6 flex items-start gap-2.5 rounded-2xl border bg-white p-4 text-[12px] text-gray-600">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-yellow-600" />
              <p>
                <span className="font-bold text-gray-900">Wholesale pricing &amp; itemised estimates.</span>{" "}
                DMK Mart accounts are for verified businesses only — your details stay private and are used solely for order fulfilment.
              </p>
            </div>
          )}
        </div>
      </div>
    </StoreChrome>
  );
}

export default function AccountPage() {
  return (
    <Suspense fallback={null}>
      <AccountInner />
    </Suspense>
  );
}
