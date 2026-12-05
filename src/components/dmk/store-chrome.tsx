"use client";

import { useEffect, useState, type ReactNode } from "react";
import { SiteHeaderV2 } from "./site-header-v2";
import { SiteFooter } from "./site-footer";
import { CartDrawer } from "./cart-drawer";
import { CheckoutDialog } from "./checkout-dialog";
import { WhatsAppFloat } from "./whatsapp-float";
import { LiveContentProvider } from "./live-content-context";
import { LiveEditOverlay } from "./live-edit-overlay";
import { ForcePasswordDialog } from "./force-password-dialog";
import { useCustomerSession } from "@/lib/customer-client";
import { ensureGateCookie } from "@/lib/customer-session";

/** Shared storefront chrome: header + footer + cart/checkout overlays on every route. */
export function StoreChrome({ children }: { children: ReactNode }) {
  const [checkout, setCheckout] = useState(false);
  const [couponCode, setCouponCode] = useState("");
  const [couponDisc, setCouponDisc] = useState(0);

  // Self-healing session: keep the httpOnly gate cookie in step with the
  // localStorage token so /account, /account/orders, /choose-warehouse and
  // every other gated page open directly instead of re-asking for a login.
  useEffect(() => {
    ensureGateCookie().then((ok) => {
      if (ok) useCustomerSession.getState().refresh();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // LIVE TIER — when the admin changes a customer's price tier (or approval
  // status) the next /api/auth/me must refetch WITHOUT waiting for a re-login.
  // Re-sync whenever the tab becomes visible again (and on reconnect), so the
  // buyer sees their new slab prices the moment they come back to the site.
  useEffect(() => {
    const resync = () => {
      if (document.visibilityState === "visible") useCustomerSession.getState().load();
    };
    document.addEventListener("visibilitychange", resync);
    window.addEventListener("online", resync);
    return () => {
      document.removeEventListener("visibilitychange", resync);
      window.removeEventListener("online", resync);
    };
  }, []);

  // LOGOUT SAFETY — the browser's back/forward cache can redisplay a page that
  // was rendered BEFORE logout without asking the server. Reload once so the
  // edge login gate re-checks the (now cleared) session cookie.
  useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) window.location.reload();
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  // ?next=checkout return flow — after logging in from the checkout gate, the account
  // page redirects back to this page with ?next=checkout; auto-reopen checkout once the
  // session is confirmed logged-in (guests just stay on the page, cart untouched).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("next") !== "checkout") return;
    params.delete("next");
    const qs = params.toString();
    window.history.replaceState({}, "", window.location.pathname + (qs ? `?${qs}` : ""));
    useCustomerSession.getState().load().then(() => {
      if (useCustomerSession.getState().customer) setCheckout(true);
    });
  }, []);

  return (
    <LiveContentProvider>
    <div className="flex min-h-screen flex-col bg-gray-50">
      <SiteHeaderV2 />
      <main className="flex-1">{children}</main>
      <div className="mt-auto">
        <SiteFooter />
      </div>
      <WhatsAppFloat />
      <CartDrawer
        onCheckout={(code, disc) => {
          setCouponCode(code || "");
          setCouponDisc(disc || 0);
          setCheckout(true);
        }}
      />
      <CheckoutDialog open={checkout} onOpenChange={setCheckout} couponCode={couponCode} couponDisc={couponDisc} />
      <ForcePasswordDialog />
      <LiveEditOverlay />
    </div>
    </LiveContentProvider>
  );
}
