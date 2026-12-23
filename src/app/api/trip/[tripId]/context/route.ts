/**
 * GET /api/trip/[tripId]/context — data for the /trip/[tripId]/order page.
 *
 * Customer-authenticated. Returns the stored trip event (trip/vehicle/route),
 * the serving warehouse for the trip's belt, and the offer products stocked
 * there — the campaign landing experience.
 */

import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { customerFromReq } from "@/lib/customer-auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, ctx: { params: Promise<{ tripId: string }> }) {
  try {
    const customerId = customerFromReq(req);
    if (!customerId) return NextResponse.json({ error: "Sign in first", authRequired: true }, { status: 401 });
    const { tripId } = await ctx.params;

    const event = await db.erpTripEvent.findFirst({
      where: { tripId, eventType: "trip.dispatched" },
      orderBy: { receivedAt: "desc" },
    });
    if (!event) return NextResponse.json({ error: "Trip not found" }, { status: 404 });

    // serving warehouse — belt code → godown (name/code/city match), else default
    const warehouses = await db.warehouse.findMany({ where: { active: true }, select: { id: true, name: true, code: true, city: true } });
    const belt = (event.beltCode || "").toUpperCase();
    const warehouse =
      warehouses.find((w) => (w.code || "").toUpperCase() === (event.warehouseCode || "").toUpperCase()) ||
      warehouses.find((w) => belt === "PUNE" && (w.name || "").toLowerCase().includes("pune")) ||
      warehouses.find((w) => belt === "KOLHAR" && /kolhar|nagar/.test((w.name || "").toLowerCase())) ||
      warehouses.find((w) => w.city && event.routeName && event.routeName.toLowerCase().includes(w.city.toLowerCase())) ||
      null;

    const stockFilter = warehouse ? { warehouseStocks: { some: { warehouseId: warehouse.id, qty: { gt: 0 } } } } : {};
    let products = await db.product.findMany({
      where: { active: true, dealPrice: { gt: 0 }, ...stockFilter },
      select: { id: true, name: true, sku: true, unit: true, mrp: true, dealerPrice: true, dealPrice: true, image: true, company: true },
      take: 8,
      orderBy: { updatedAt: "desc" },
    });
    if (!products.length) {
      products = await db.product.findMany({
        where: { active: true, isFeatured: true, ...stockFilter },
        select: { id: true, name: true, sku: true, unit: true, mrp: true, dealerPrice: true, dealPrice: true, image: true, company: true },
        take: 8,
        orderBy: { updatedAt: "desc" },
      });
    }

    return NextResponse.json({
      trip: {
        tripId: event.tripId,
        tripNumber: event.tripNumber,
        routeName: event.routeName,
        routeCode: event.routeCode,
        warehouseCode: event.warehouseCode,
        beltCode: event.beltCode,
        dispatchedAt: event.dispatchedAt,
        towns: JSON.parse(event.townsJson || "[]"),
      },
      warehouse: warehouse ? { id: warehouse.id, name: warehouse.name, city: warehouse.city } : null,
      products,
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "context failed" }, { status: 500 });
  }
}
