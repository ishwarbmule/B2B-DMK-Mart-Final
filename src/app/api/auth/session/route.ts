/**
 * POST /api/auth/session — sync an existing (legacy) customer token into the
 * storefront-gate cookie. Buyers who logged in before the login-first gate
 * carry their token in localStorage only; the /login page calls this on mount
 * so the middleware recognizes them instead of forcing a re-login.
 * Auth: x-customer-token header (same as every customer API).
 */
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { customerFromReq, isHttpsReq } from "@/lib/customer-auth";
import { autoWarehouseCookie } from "@/lib/warehouse-auto";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const customerId = customerFromReq(req);
  if (!customerId) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const customer = await db.customer.findUnique({
    where: { id: customerId },
    select: { id: true, name: true, shopName: true, phone: true, status: true, city: true },
  });
  if (!customer || customer.status !== "APPROVED") {
    return NextResponse.json({ error: "Account not approved" }, { status: 403 });
  }
  const res = NextResponse.json({ ok: true, customer });
  const token = req.headers.get("x-customer-token") || "";
  res.cookies.set("dmk_sess", token, {
    httpOnly: true, sameSite: "lax", secure: isHttpsReq(req),
    path: "/", maxAge: 60 * 60 * 24 * 30,
  });
  // self-heal a missing warehouse pick too: buyers who logged in before the
  // auto-default existed (or whose cookie got evicted) get their admin-
  // configured home godown back without seeing the chooser again
  await autoWarehouseCookie(res, req, customer.city, req.cookies.get("dmk_wh")?.value);
  return res;
}
