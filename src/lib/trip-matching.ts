/**
 * trip-matching.ts — pick the customers a dispatched trip should notify.
 *
 * Eligibility (all required):
 *  • Customer.status = APPROVED (active + approved in this repo's vocabulary)
 *  • online access enabled → the customer can actually sign in (password set —
 *    ERP-imported customers receive an unguessable password at import, so they
 *    count; true passwordless-only accounts would be excluded)
 *  • phone normalizes to a valid Indian WhatsApp number
 *  • !whatsappOptOut (admin toggle / STOP)
 *
 * Match priority (first hit wins, one row per customer):
 *  1. mapping.routeCode === trip.routeCode (admin/ERP pinned route)
 *  2. normalized customer town hits the trip's town list (matchTownList —
 *     alias/paren/token tolerant)
 *  3. belt-wide route: trip carries a belt but no towns → every customer whose
 *     mapping.beltCode equals the trip belt
 */

import { db } from "@/lib/db";
import { matchTownList, matchTown } from "./town-normalize";
import { normalizeIndianPhone } from "./whatsapp";

export type TripTargetInput = {
  tripId: string;
  routeCode: string;
  beltCode: string;
  towns: string[];
};

export type MatchedCustomer = {
  customerId: string;
  name: string;
  shopName: string;
  phone: string;
  city: string;
  beltCode: string;
  routeCode: string;
  matchMethod: string; // ROUTE | TOWN | BELT
  matchedTown: string;
  confidence: number;
};

export async function findTripTargets(input: TripTargetInput): Promise<{
  targets: MatchedCustomer[];
  scanned: number;
  skippedNotApproved: number;
  skippedNoWhatsapp: number;
  skippedOptedOut: number;
  skippedOffline: number;
}> {
  const rows = await db.customerLocationMapping.findMany({
    include: { customer: { select: { id: true, name: true, shopName: true, phone: true, city: true, status: true, password: true, whatsappOptOut: true } } },
  });

  const targets = new Map<string, MatchedCustomer>();
  let skippedNotApproved = 0, skippedNoWhatsapp = 0, skippedOptedOut = 0, skippedOffline = 0;

  for (const row of rows) {
    const c = row.customer;
    if (!c) continue;
    if (c.status !== "APPROVED") { skippedNotApproved++; continue; }
    if (c.whatsappOptOut) { skippedOptedOut++; continue; }
    if (!normalizeIndianPhone(c.phone)) { skippedNoWhatsapp++; continue; }
    if (!c.password) { skippedOffline++; continue; } // no online access (cannot sign in)

    let hit: MatchedCustomer | null = null;

    // 1 — exact route pin
    if (input.routeCode && row.routeCode && row.routeCode === input.routeCode) {
      hit = {
        customerId: c.id, name: c.name, shopName: c.shopName, phone: c.phone, city: c.city,
        beltCode: row.beltCode || "UNMAPPED", routeCode: row.routeCode,
        matchMethod: "ROUTE", matchedTown: "", confidence: 1,
      };
    }

    // 2 — normalized town ∈ trip towns
    if (!hit && input.towns.length) {
      const t = matchTownList(c.city || "", input.towns);
      if (t) {
        hit = {
          customerId: c.id, name: c.name, shopName: c.shopName, phone: c.phone, city: c.city,
          beltCode: row.beltCode || t.beltCode, routeCode: row.routeCode || "",
          matchMethod: "TOWN", matchedTown: t.townRaw, confidence: t.confidence,
        };
      }
    }

    // 3 — belt-wide route (trip has belt but no town list)
    if (!hit && !input.towns.length && input.beltCode && row.beltCode === input.beltCode) {
      hit = {
        customerId: c.id, name: c.name, shopName: c.shopName, phone: c.phone, city: c.city,
        beltCode: row.beltCode, routeCode: row.routeCode || "",
        matchMethod: "BELT", matchedTown: "", confidence: 0.7,
      };
    }

    if (hit) targets.set(hit.customerId, hit);
  }

  return {
    targets: [...targets.values()],
    scanned: rows.length,
    skippedNotApproved,
    skippedNoWhatsapp,
    skippedOptedOut,
    skippedOffline,
  };
}

/** Belt for a customer's city (used by the mapping UI suggestion chips). */
export function suggestBelt(city: string): { beltCode: string; townRaw: string; confidence: number } {
  const m = matchTown(city || "");
  return m ? { beltCode: m.beltCode, townRaw: m.townRaw, confidence: m.confidence } : { beltCode: "UNMAPPED", townRaw: "", confidence: 0 };
}
