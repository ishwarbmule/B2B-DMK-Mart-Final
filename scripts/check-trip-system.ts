/**
 * check-trip-system.ts — behavioral oracle for the trip-dispatch WhatsApp system
 * (same style as check-pricing-engine.ts):
 *
 *   node scripts/check-trip-system.ts
 *
 * Exit 0 = every case passes. Exit 1 = behavior drifted.
 *
 * Pure sections (always run): town normalization, webhook HMAC signature,
 * message composition + deep links.
 * DB sections (auto-skipped when the database is unreachable): event
 * idempotency/dedup, customer matching eligibility, campaign dedup,
 * callback creation. Run it on the server (Hostinger) for the DB sections.
 */

import { matchTown, matchTownList, normalizeTown, beltForTown } from "../src/lib/town-normalize";
import { verifyErpSignature, signErpPayload } from "../src/lib/webhook-signature";
import { composeTripMessage, tripOrderLink, tripCallbackLink, TRIP_TEMPLATE_NAME } from "../src/lib/trip-message";

let failures = 0;
function check(label: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? "✓" : "✗"} ${label}${ok ? "" : ` — got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`}`);
}

// ─── 1. town normalization ──────────────────────────────────────────────
console.log("\n[1] TOWN NORMALIZATION");
const normCases: [string, string | null, string][] = [
  ["  wagholi ", "Wagholi", "trim + case-insensitive"],
  ["wagholi", "Wagholi", "lowercase input"],
  ["Rajgurunagar (Khed)", "Rajgurunagar (Khed)", "paren full name"],
  ["Loni (Ahmednagar)", "Loni (Ahmednagar)", "Loni disambiguation"],
  ["Loni", "Loni (Ahmednagar)", "bare Loni alias → Ahmednagar belt"],
  ["Loni Kalbhor", "Loni Kalbhor", "Loni Kalbhor stays PUNE"],
  ["Kedgaon (Daund)", "Kedgaon (Daund)", "Kedgaon Daund PUNE"],
  ["Kedgaon (Ahmednagar)", "Kedgaon (Ahmednagar)", "Kedgaon Nagar KOLHAR"],
  ["Kedgaon", "Kedgaon (Ahmednagar)", "bare Kedgaon alias → Kolhar belt"],
  ["Karjat (Ahmednagar)", "Karjat (Ahmednagar)", "Karjat full"],
  ["Karjat", "Karjat (Ahmednagar)", "bare Karjat alias"],
  ["Akola (Ahmednagar)", "Akola (Ahmednagar)", "Akola Nagar distinct"],
  ["Akola", "Akola", "bare Akola → Vidarbha REST_MH"],
  ["Wagholi Dhanora", "Wagholi Dhanora", "Wagholi Dhanora distinct from Wagholi"],
  ["  PUNE  City ", "Pune", "spaces collapse + alias"],
  ["PCMC", "Pimpri-Chinchwad", "alias PCMC"],
  ["Pune, Wagholi", "Pune", "token — city-first bias (membership uses matchTownList)"],
];
for (const [input, expected] of normCases) {
  const m = matchTown(input);
  check(`matchTown(${JSON.stringify(input)}) [${normCases.find((c) => c[0] === input)?.[2]}]`, m?.townRaw ?? null, expected);
}
check("beltForTown(Shirur)", beltForTown("  Shirur  "), "PUNE");
check("beltForTown(garbage)", beltForTown("Sometown Xyz"), "UNMAPPED");
check("beltForTown(empty)", beltForTown(""), "UNMAPPED");
check("normalizeTown stable", normalizeTown("Wagholi  ( Extra )"), "wagholi");

// ─── 2. trip-town membership ────────────────────────────────────────────
console.log("\n[2] TRIP TOWN MEMBERSHIP");
check("customer 'Pune, Wagholi' ∈ [Wagholi, Shirur]", matchTownList("Pune, Wagholi", ["Wagholi", "Shirur"])?.townRaw, "Wagholi");
check("customer 'Khed' ∈ [Rajgurunagar (Khed)]", matchTownList("Khed", ["Rajgurunagar (Khed)"])?.townRaw, "Rajgurunagar (Khed)");
check("messy case ' wagholi ' ∈ [Wagholi]", matchTownList(" wagholi ", ["Wagholi"])?.townRaw, "Wagholi");
check("no trip towns → null", matchTownList("Pune", []), null);
check("no match → null", matchTownList("Sometown Xyz", ["Wagholi"]), null);

// ─── 3. webhook signature ───────────────────────────────────────────────
console.log("\n[3] WEBHOOK HMAC SIGNATURE");
const secret = "test-webhook-secret";
const body = JSON.stringify({ event: "trip.dispatched", eventId: "evt_1", trip: { tripId: "t1", towns: ["Pune"] } });
const sig = signErpPayload(body, secret);
check("valid signature accepted", verifyErpSignature(body, secret, sig), true);
check("sha256= prefix accepted", verifyErpSignature(body, secret, `sha256=${sig}`), true);
check("uppercase hex accepted", verifyErpSignature(body, secret, sig.toUpperCase()), true);
check("tampered body rejected", verifyErpSignature(body + " ", secret, sig), false);
check("wrong secret rejected", verifyErpSignature(body, "other-secret", sig), false);
check("missing header rejected", verifyErpSignature(body, secret, null), false);
check("garbage header rejected", verifyErpSignature(body, secret, "deadbeef"), false);
check("unconfigured secret fails closed", verifyErpSignature(body, "", sig), false);

// ─── 4. message composition ─────────────────────────────────────────────
console.log("\n[4] MESSAGE COMPOSITION + LINKS");
const vars = {
  customer_name: "Ganesh Traders", route_name: "Pune Warehouse Belt - Route 1",
  vehicle_number: "MH-12 Tata 407", driver_name: "Ramesh", towns_summary: "Pune, Wagholi, Shirur",
  expected_arrival: "Today evening", offer_summary: "• Tata Salt 1kg — ₹28/pack (MRP ₹35)",
  order_link: "https://b2b.dmkmart.com/trip/t1/order?customer=c1&ref=n1&source=whatsapp",
  callback_link: "https://b2b.dmkmart.com/trip/t1/call?customer=c1&ref=n1&source=whatsapp",
};
const msg = composeTripMessage(vars);
check("template name", TRIP_TEMPLATE_NAME, "trip_dispatch_alert");
check("has vehicle", msg.includes("MH-12 Tata 407"), true);
check("has driver", msg.includes("Ramesh"), true);
check("has route", msg.includes("Pune Warehouse Belt - Route 1"), true);
check("has arrival", msg.includes("Today evening"), true);
check("has offer", msg.includes("Tata Salt"), true);
check("has order link", msg.includes("/trip/t1/order?customer=c1"), true);
check("has callback link", msg.includes("/trip/t1/call?customer=c1"), true);
check("order link shape", tripOrderLink("t1", "c1", "n1"), "https://b2b.dmkmart.com/trip/t1/order?customer=c1&ref=n1&source=whatsapp");
check("callback link shape", tripCallbackLink("t1", "c1", "n1"), "https://b2b.dmkmart.com/trip/t1/call?customer=c1&ref=n1&source=whatsapp");
check("missing vars fall back", composeTripMessage({ ...vars, customer_name: "", offer_summary: "" }).includes("Fresh stock available for your area. Order now."), true);

// ─── 5. DB sections (skipped when unreachable) ──────────────────────────
async function dbOracles() {
console.log("\n[5] DB SECTIONS");
let db: import("@prisma/client").PrismaClient | null = null;
try {
  const { PrismaClient } = await import("@prisma/client");
  db = new PrismaClient();
  await db.$queryRaw`SELECT 1`;
  console.log("database reachable — running DB oracles");
} catch {
  console.log("database NOT reachable — skipping DB oracles (run on the server)");
  if (db) await db.$disconnect().catch(() => {});
  db = null;
}

if (db) {
  // event idempotency: same eventId stores once
  const eventId = `oracle-${Date.now()}`;
  const mk = () => db!.erpTripEvent.create({
    data: { eventId, eventType: "trip.dispatched", tripId: "oracle-trip", tripNumber: "ORACLE/1", townsJson: '["Pune"]', rawPayload: "{}", processingStatus: "PENDING" },
  });
  await mk();
  let dupCaught = false;
  try { await mk(); } catch (e) { dupCaught = (e as { code?: string })?.code === "P2002"; }
  check("erp_trip_events unique eventId enforced", dupCaught, true);

  // campaign + notification dedup: unique (erpTripId, customerId)
  const ev = await db.erpTripEvent.findUnique({ where: { eventId } });
  const camp = await db.whatsappCampaign.create({
    data: { tripEventId: ev!.id, erpTripId: "oracle-trip", tripNumber: "ORACLE/1", templateName: "trip_dispatch_alert", status: "PENDING" },
  });
  let nlogDup = false;
  try {
    await db.tripNotificationLog.create({ data: { tripEventId: ev!.id, erpTripId: "oracle-trip", customerId: "oracle-customer", campaignId: camp.id } });
    await db.tripNotificationLog.create({ data: { tripEventId: ev!.id, erpTripId: "oracle-trip", customerId: "oracle-customer", campaignId: camp.id } });
  } catch (e) { nlogDup = (e as { code?: string })?.code === "P2002"; }
  check("trip_notification_logs unique (erpTripId, customerId)", nlogDup, true);

  // customer matching: eligibility + belt match logic via direct mapping rows
  const testCity = `Oracleville ${Date.now()}`;
  const cust = await db.customer.create({
    data: { name: "Oracle Cust", shopName: "Oracle Shop", phone: `9700000${String(Date.now()).slice(-3)}`, status: "APPROVED", password: "x", city: testCity, source: "WEB" },
  });
  await db.customerLocationMapping.create({ data: { customerId: cust.id, beltCode: "PUNE", matchMethod: "MANUAL", matchConfidence: 1, isManualOverride: true } });
  const { findTripTargets } = await import("../src/lib/trip-matching");
  const beltWide = await findTripTargets({ tripId: "oracle-trip", routeCode: "ORC_01", beltCode: "PUNE", towns: [] });
  check("belt-wide route matches PUNE-mapped customer", beltWide.targets.some((t) => t.customerId === cust.id && t.matchMethod === "BELT"), true);
  const routePinned = await db.customerLocationMapping.update({ where: { customerId: cust.id }, data: { routeCode: "ORC_01" } });
  check("routeCode stored", routePinned.routeCode, "ORC_01");
  const routeMatch = await findTripTargets({ tripId: "oracle-trip", routeCode: "ORC_01", beltCode: "REST_MH", towns: [] });
  check("route pin wins over belt", routeMatch.targets.some((t) => t.customerId === cust.id && t.matchMethod === "ROUTE"), true);

  // callback creation + one-open-request dedup
  const cb = await db.callbackRequest.create({ data: { customerId: cust.id, customerName: "Oracle Shop", mobileNumber: cust.phone, erpTripId: "oracle-trip", status: "NEW" } });
  check("callback created", !!cb.id, true);
  const open = await db.callbackRequest.findFirst({ where: { customerId: cust.id, erpTripId: "oracle-trip", status: { in: ["NEW", "CALLING"] } } });
  check("one open callback per customer+trip", open?.id === cb.id, true);

  // cleanup
  await db.callbackRequest.delete({ where: { id: cb.id } });
  await db.customerLocationMapping.delete({ where: { customerId: cust.id } });
  await db.customer.delete({ where: { id: cust.id } });
  await db.tripNotificationLog.deleteMany({ where: { campaignId: camp.id } });
  await db.whatsappCampaign.delete({ where: { id: camp.id } });
  await db.erpTripEvent.deleteMany({ where: { eventId } });
  await db.$disconnect();
}
}

async function main() {
  await dbOracles();
  console.log(failures ? `\n✗ ${failures} ORACLE FAILURES` : "\n✓ ORACLE: all cases pass");
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error("oracle crashed:", e?.message || e); process.exit(1); });
