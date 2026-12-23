/**
 * trip-message.ts — PURE message composition for trip-dispatch campaigns.
 * No DB / no imports beyond maharashtra helpers so the oracle can test it.
 *
 * Template: trip_dispatch_alert. The QR device (Baileys) sends free-form texts
 * only — no interactive buttons — so the two actions ride as deep links in the
 * body (the spec's sanctioned fallback for providers without buttons).
 * Randomized opener/closer variants keep consecutive campaign texts from being
 * identical (same anti-ban design as whatsapp-templates.ts).
 */

export const TRIP_TEMPLATE_NAME = "trip_dispatch_alert";

export type TripMessageVars = {
  customer_name: string;
  route_name: string;
  vehicle_number: string;
  driver_name: string;
  towns_summary: string;
  expected_arrival: string;
  offer_summary: string;
  order_link: string;
  callback_link: string;
};

const OPENERS = [
  (v: TripMessageVars) =>
    `🚚 *Vehicle Departing for Your Area*\n\nDear ${v.customer_name},\n\nOur vehicle *${v.vehicle_number}* driven by *${v.driver_name}* is departing for your area ${v.expected_arrival}.`,
  (v: TripMessageVars) =>
    `📦 *Delivery Trip Dispatched*\n\nNamaste ${v.customer_name} ji,\n\nVehicle *${v.vehicle_number}* (driver: ${v.driver_name}) has left for your area ${v.expected_arrival}.`,
  (v: TripMessageVars) =>
    `🛻 *Your Area Delivery Today*\n\nHello ${v.customer_name},\n\nGood news — vehicle *${v.vehicle_number}* with driver ${v.driver_name} is on the ${v.route_name} route ${v.expected_arrival}.`,
];

const CLOSERS = [
  () => `Tap below to place your order or request a call from our manager.`,
  () => `Stock reaches your town soon — order now or ask our manager to call you.`,
  () => `Reply with an order today and it ships with this vehicle.`,
];

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

/** Render the campaign text. Falls back gracefully for missing variables. */
export function composeTripMessage(v: TripMessageVars): string {
  const safe: TripMessageVars = {
    customer_name: v.customer_name || "Customer",
    route_name: v.route_name || "your delivery route",
    vehicle_number: v.vehicle_number || "—",
    driver_name: v.driver_name || "our driver",
    towns_summary: v.towns_summary || "your town",
    expected_arrival: v.expected_arrival || "today",
    offer_summary: v.offer_summary || "Fresh stock available for your area. Order now.",
    order_link: v.order_link,
    callback_link: v.callback_link,
  };
  return [
    pick(OPENERS)(safe),
    ``,
    `Route: ${safe.route_name}`,
    `Towns on the way: ${safe.towns_summary}`,
    `Expected arrival: ${safe.expected_arrival}`,
    ``,
    `Today's offers:`,
    safe.offer_summary,
    ``,
    pick(CLOSERS)(),
    ``,
    `🛒 *Put Your Order*: ${safe.order_link}`,
    `📞 *Get a Call*: ${safe.callback_link}`,
  ].join("\n");
}

export function siteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || "https://b2b.dmkmart.com").replace(/\/+$/, "");
}

export function tripOrderLink(tripId: string, customerId: string, ref: string): string {
  return `${siteUrl()}/trip/${encodeURIComponent(tripId)}/order?customer=${encodeURIComponent(customerId)}${ref ? `&ref=${encodeURIComponent(ref)}` : ""}&source=whatsapp`;
}

export function tripCallbackLink(tripId: string, customerId: string, ref: string): string {
  return `${siteUrl()}/trip/${encodeURIComponent(tripId)}/call?customer=${encodeURIComponent(customerId)}${ref ? `&ref=${encodeURIComponent(ref)}` : ""}&source=whatsapp`;
}
