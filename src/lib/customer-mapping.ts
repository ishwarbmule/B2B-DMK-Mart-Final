/**
 * customer-mapping.ts — assign every customer to a warehouse belt / route /
 * normalized town (customer_location_mapping table).
 *
 * Auto-mapping resolves Customer.city against the belt town master
 * (src/lib/town-normalize.ts). Manual admin overrides (isManualOverride=true)
 * are NEVER overwritten by re-runs. UNMAPPED customers surface in the admin
 * Trip Campaigns → Location mapping tab with suggestions.
 */

import { db } from "@/lib/db";
import { matchTown } from "./town-normalize";

export type MapOutcome = {
  customerId: string;
  shopName: string;
  city: string;
  beltCode: string;
  townRaw: string;
  method: string;
  confidence: number;
};

/** Upsert one customer's mapping. Manual overrides win unless force=true. */
export async function mapCustomerRow(
  customerId: string,
  city: string,
  opts?: { manual?: { beltCode: string; routeCode?: string; townRaw?: string } },
): Promise<void> {
  const manual = opts?.manual;
  const existing = await db.customerLocationMapping.findUnique({ where: { customerId } });
  if (existing?.isManualOverride && !manual) return; // admin pin — never auto-overwrite

  if (manual) {
    await db.customerLocationMapping.upsert({
      where: { customerId },
      create: {
        customerId,
        beltCode: manual.beltCode || "UNMAPPED",
        routeCode: manual.routeCode || "",
        townRaw: manual.townRaw || city || "",
        townNormalized: manual.townRaw ? matchTown(manual.townRaw)?.townRaw || manual.townRaw : "",
        matchMethod: "MANUAL",
        matchConfidence: 1,
        isManualOverride: true,
      },
      update: {
        beltCode: manual.beltCode || "UNMAPPED",
        routeCode: manual.routeCode || "",
        townRaw: manual.townRaw || city || "",
        matchMethod: "MANUAL",
        matchConfidence: 1,
        isManualOverride: true,
      },
    });
    return;
  }

  const hit = matchTown(city || "");
  await db.customerLocationMapping.upsert({
    where: { customerId },
    create: {
      customerId,
      townRaw: hit?.townRaw || city || "",
      townNormalized: hit?.townRaw || "",
      beltCode: hit?.beltCode || "UNMAPPED",
      matchMethod: hit?.method || "NONE",
      matchConfidence: hit?.confidence ?? 0,
    },
    update: {
      townRaw: hit?.townRaw || city || "",
      townNormalized: hit?.townRaw || "",
      beltCode: hit?.beltCode || "UNMAPPED",
      matchMethod: hit?.method || "NONE",
      matchConfidence: hit?.confidence ?? 0,
    },
  });
}

/** Re-run auto-mapping for every customer. Returns a summary for the admin UI. */
export async function autoMapAllCustomers(): Promise<{
  total: number; mapped: number; unmapped: number; manualKept: number;
  unmappedRows: MapOutcome[];
}> {
  const customers = await db.customer.findMany({
    select: { id: true, shopName: true, name: true, city: true },
    orderBy: { createdAt: "desc" },
  });
  let mapped = 0, unmapped = 0, manualKept = 0;
  const unmappedRows: MapOutcome[] = [];
  for (const c of customers) {
    const existing = await db.customerLocationMapping.findUnique({ where: { customerId: c.id } });
    if (existing?.isManualOverride) { manualKept++; continue; }
    const hit = matchTown(c.city || "");
    await db.customerLocationMapping.upsert({
      where: { customerId: c.id },
      create: {
        customerId: c.id,
        townRaw: hit?.townRaw || c.city || "",
        townNormalized: hit?.townRaw || "",
        beltCode: hit?.beltCode || "UNMAPPED",
        matchMethod: hit?.method || "NONE",
        matchConfidence: hit?.confidence ?? 0,
      },
      update: {
        townRaw: hit?.townRaw || c.city || "",
        townNormalized: hit?.townRaw || "",
        beltCode: hit?.beltCode || "UNMAPPED",
        matchMethod: hit?.method || "NONE",
        matchConfidence: hit?.confidence ?? 0,
      },
    });
    if (hit) mapped++;
    else {
      unmapped++;
      if (unmappedRows.length < 500) {
        unmappedRows.push({ customerId: c.id, shopName: c.shopName || c.name, city: c.city || "", beltCode: "UNMAPPED", townRaw: "", method: "NONE", confidence: 0 });
      }
    }
  }
  return { total: customers.length, mapped, unmapped, manualKept, unmappedRows };
}

/** Seed/refresh the belt + town master from src/lib/maharashtra.ts. Idempotent:
 *  upserts by (beltCode, townNormalized); never deletes existing rows. */
export async function seedTripMaster(): Promise<{ belts: number; towns: number }> {
  const { MAHARASHTRA_GROUPS } = await import("./maharashtra");
  const { beltTownMaster } = await import("./town-normalize");
  const codeByLabel: Record<string, string> = {
    "Pune warehouse belt": "PUNE",
    "Kolhar warehouse belt": "KOLHAR",
    "Rest of Maharashtra": "REST_MH",
  };
  let belts = 0;
  for (const g of MAHARASHTRA_GROUPS) {
    const code = codeByLabel[g.label];
    if (!code) continue;
    await db.warehouseBelt.upsert({ where: { code }, create: { code, name: g.label }, update: { name: g.label } });
    belts++;
  }
  const master = beltTownMaster();
  let towns = 0;
  for (const t of master) {
    const { normalizeTown } = await import("./town-normalize");
    const norm = normalizeTown(t.townRaw);
    const aliases = JSON.stringify(t.aliases || []);
    const existing = await db.routeTown.findUnique({
      where: { beltCode_townNormalized: { beltCode: t.beltCode, townNormalized: norm } },
    });
    if (existing) {
      await db.routeTown.update({ where: { id: existing.id }, data: { townRaw: t.townRaw, townAliases: aliases, isActive: true } });
    } else {
      await db.routeTown.create({ data: { beltCode: t.beltCode, townRaw: t.townRaw, townNormalized: norm, townAliases: aliases } });
      towns++;
    }
  }
  return { belts, towns };
}
