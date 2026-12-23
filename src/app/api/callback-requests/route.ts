/**
 * POST /api/callback-requests — "Get a Call" action from a trip WhatsApp message.
 *
 * Customer-authenticated (Bearer customer token). The manager's personal number
 * is NEVER exposed to the customer: the request lands here, the admin/manager
 * dashboard picks it up, and the belt's warehouse manager gets a best-effort
 * heads-up text via the QR device (never breaks the flow).
 */

import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { customerFromReq } from "@/lib/customer-auth";
import { getWhatsAppStatus, sendWhatsAppMessage } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const customerId = customerFromReq(req);
    if (!customerId) return NextResponse.json({ error: "Sign in first" }, { status: 401 });
    const body = (await req.json()) as {
      erpTripId?: string; tripNumber?: string; routeCode?: string;
      warehouseCode?: string; beltCode?: string; notes?: string;
    };

    const customer = await db.customer.findUnique({
      where: { id: customerId },
      select: { id: true, name: true, shopName: true, phone: true, city: true, status: true },
    });
    if (!customer || customer.status !== "APPROVED") {
      return NextResponse.json({ error: "Account not active" }, { status: 403 });
    }

    // one open request per customer per trip — duplicates are absorbed
    const existing = await db.callbackRequest.findFirst({
      where: { customerId, erpTripId: body.erpTripId || "", status: { in: ["NEW", "CALLING"] } },
    });
    if (existing) {
      return NextResponse.json({ ok: true, callbackId: existing.id, duplicate: true });
    }

    const cb = await db.callbackRequest.create({
      data: {
        customerId: customer.id,
        customerName: customer.shopName || customer.name,
        mobileNumber: customer.phone,
        town: customer.city || "",
        erpTripId: body.erpTripId || "",
        tripNumber: body.tripNumber || "",
        routeCode: body.routeCode || "",
        warehouseCode: body.warehouseCode || "",
        beltCode: body.beltCode || "",
        notes: body.notes || "",
        status: "NEW",
      },
    });

    // best-effort manager heads-up via the QR device — never breaks the request
    if (getWhatsAppStatus().status === "connected" && (body.erpTripId || body.tripNumber)) {
      try {
        const managers = body.beltCode
          ? await db.warehouseManager.findMany({
              where: { active: true, phone: { not: "" }, warehouse: { OR: [{ name: { contains: body.beltCode === "PUNE" ? "Pune" : "Kolhar" } }, { code: { contains: body.warehouseCode || "" } }] } },
              take: 2,
            })
          : [];
        for (const m of managers) {
          await sendWhatsAppMessage(
            m.phone,
            `📞 *Callback request*\n\n${customer.shopName || customer.name} (${customer.city || "—"}, ${customer.phone}) asked for a call about trip ${body.tripNumber || body.erpTripId}. Open the admin Trip Campaigns → Callbacks board.`,
            { otp: false },
          ).catch(() => {});
        }
      } catch {
        // notification is optional sugar
      }
    }

    return NextResponse.json({ ok: true, callbackId: cb.id });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "callback request failed" },
      { status: 500 },
    );
  }
}
