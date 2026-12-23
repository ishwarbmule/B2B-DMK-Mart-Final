/**
 * POST /api/trip-link-click — records which WhatsApp campaign button the
 * customer tapped (ORDER | CALLBACK). The deep links carry the notification's
 * log id (`ref`); updating is keyed on that unguessable cuid, no auth needed
 * and no customer data is returned.
 */

import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { ref?: string; kind?: string };
    const ref = String(body.ref || "");
    const kind = body.kind === "CALLBACK" ? "CALLBACK" : "ORDER";
    if (!ref) return NextResponse.json({ ok: false }, { status: 400 });
    await db.whatsappMessageLog.updateMany({
      where: { notificationLogId: ref },
      data: { buttonClicked: kind, updatedAt: new Date() },
    });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false }, { status: 200 }); // tracking must never block UX
  }
}
