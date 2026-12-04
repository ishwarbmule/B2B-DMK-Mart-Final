/**
 * AUTO-DEFAULT WAREHOUSE — the admin-configured service area decides.
 *
 * The admin lists each godown's nearby cities/towns (Admin → Warehouses →
 * Nearby cities, and pins the godown on the Store Map). When a buyer's profile
 * city is in that list, the godown is selected FOR them as the default
 * warehouse: the dmk_wh cookie is set automatically at login / OTP verify /
 * session heal, so the buyer lands straight in their own godown's catalog —
 * the /choose-warehouse step only appears for buyers whose city matches NO
 * godown (rest-of-Maharashtra etc.), who still pick manually.
 *
 * Deliberately CONFIDENT-MATCH ONLY: no fuzzy guessing. An explicit entry in
 * the admin's list (case-insensitive, paren-suffix tolerant, fragment match
 * for messy values like "Pune, Wagholi") is required — otherwise the buyer
 * keeps the chooser.
 */
import type { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { isHttpsReq } from "@/lib/customer-auth";
import { warehouseForNearbyCities } from "@/lib/geo";

/** Set the dmk_wh cookie when the buyer's city matches a godown's nearby
 *  cities and they don't already carry a warehouse pick. Cheap: one query of
 *  active warehouses (a handful of rows) per login. */
export async function autoWarehouseCookie(
  res: NextResponse,
  req: NextRequest,
  city: string | null | undefined,
  existingCookie: string | undefined,
): Promise<void> {
  try {
    if (existingCookie) return; // buyer already picked — never override silently
    const trimmed = (city || "").trim();
    if (!trimmed) return;
    const whs = await db.warehouse.findMany({
      where: { active: true },
      orderBy: [{ isDefault: "desc" }, { sortOrder: "asc" }],
      select: { id: true, name: true, city: true, nearbyCities: true },
    });
    const match = warehouseForNearbyCities(whs, trimmed);
    if (!match) return;
    res.cookies.set("dmk_wh", match.id, {
      httpOnly: false, // JS-readable so the checkout/header can show the chosen location
      sameSite: "lax", secure: isHttpsReq(req),
      path: "/", maxAge: 60 * 60 * 24 * 180,
    });
  } catch {
    // never block a login because the auto-pick failed — the chooser still works
  }
}
