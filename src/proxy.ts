/**
 * Login-first storefront gate (the owner's rule: this website is ONLY for DMK
 * Mart customers — NOTHING is visible without a session: the homepage, catalog,
 * product pages AND every content page (About Us, Contact Us…) all land on
 * /login; right after login every buyer picks their warehouse (Pune / Kolhar)
 * and then sees ONLY that warehouse's products).
 *
 * EXCEPTION since the Play review block: the three legal pages Google
 * explicitly checks (Privacy Policy, Terms & Conditions, Refund & Returns)
 * are PUBLIC — see PUBLIC_LEGAL_PATHS below.
 *
 * Pages only. Every API keeps its own real auth (node HMAC verify + admin
 * bearer): the middleware cookie check is the UX gate, the APIs are the gate
 * that actually protects data.
 *
 * Public paths: /login, /admin (the portal has its own auth), /api,
 * Next internals and static assets — plus the legal pages Google's Play
 * Console reviewer fetches anonymously (privacy policy / terms / refund).
 */
import { NextRequest, NextResponse } from "next/server";
import { verifyCustomerTokenEdge, CUSTOMER_SESSION_COOKIE, CUSTOMER_WAREHOUSE_COOKIE } from "@/lib/customer-auth-edge";

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|dmk-logo.png|robots.txt|sitemap.xml|wh-pune.png|wh-kolhar.png).*)"],
};

/**
 * Public paths — the ONLY pages that render without a customer session:
 *  /login            the customer sign-in / signup door
 *  /forgot-password  public reset wizard (OTP → new password); without this the
 *                    "Forgot password?" link used to loop into the gated /account
 *  /admin            the super-admin portal (own bearer auth)
 *  /salesteam        salesperson portal (own staff login)
 *  /warehouse        warehouse-manager portal (own staff login)
 * EVERYTHING else — homepage, catalog, products, brands, account and ALL
 * content pages (/page/*, About Us / Contact Us…) — requires login.
 * APIs, Next internals and static assets are excluded via the matcher.
 *
 * EXCEPTION — the legal pages below are PUBLIC: Google Play Console's
 * privacy-policy declaration is fetched by Google's crawler WITHOUT a session,
 * so a login-gated page reads as "page not found" and blocks app review
 * ("Privacy policy page returns a page not found error"). Privacy Policy,
 * Terms & Conditions and Refund & Returns are reachable anonymously in BOTH
 * forms: the canonical /page/<slug> and the bare /<slug> (bare paths are
 * rewritten to /page/<slug> in next.config.ts, so whichever URL is declared
 * in Play Console resolves to the same page).
 */
const PUBLIC_PATHS = ["/login", "/forgot-password", "/salesteam", "/warehouse"];

const PUBLIC_LEGAL_PATHS = [
  "/page/privacy-policy", "/privacy-policy",
  "/page/terms-and-conditions", "/terms-and-conditions",
  "/page/refund-returns-policy", "/refund-returns-policy",
  "/page/refund-policy", "/refund-policy",
];

function isStaticAsset(pathname: string): boolean {
  return /\.[a-zA-Z0-9]{1,8}$/.test(pathname) && !pathname.endsWith(".php");
}

export async function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  // trailing-slash-proof matching ("/privacy-policy/" must still pass)
  const clean = pathname.replace(/\/+$/, "") || "/";
  if (
    PUBLIC_PATHS.includes(clean) ||
    PUBLIC_LEGAL_PATHS.includes(clean) ||
    clean.startsWith("/admin") ||
    isStaticAsset(pathname)
  ) {
    return NextResponse.next();
  }

  const sess = req.cookies.get(CUSTOMER_SESSION_COOKIE)?.value;
  const customerId = await verifyCustomerTokenEdge(sess);
  const next = `${pathname}${search}`.replace(/\?*$/, "");

  if (!customerId) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = next && next !== "/" ? `?next=${encodeURIComponent(next)}` : "";
    return NextResponse.redirect(url);
  }

  // logged in but no warehouse picked yet → the chooser comes first (skip for
  // the chooser itself so the buyer can change their mind later)
  const wh = req.cookies.get(CUSTOMER_WAREHOUSE_COOKIE)?.value;
  if (!wh && pathname !== "/choose-warehouse") {
    const url = req.nextUrl.clone();
    url.pathname = "/choose-warehouse";
    url.search = next && next !== "/" ? `?next=${encodeURIComponent(next)}` : "";
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}
