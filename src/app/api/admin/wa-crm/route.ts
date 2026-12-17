/**
 * WA-CRM — the WhatsApp CRM inbox that lives INSIDE the admin panel.
 *
 * GET  ?view=status         connection state, webhook URL + verify token, inbox stats
 * GET  ?view=conversations  thread list grouped per phone (last message + unread)
 * GET  ?view=thread&phone=  full conversation + linked customer
 * GET  ?view=customers&q=   approved customers w/ phone (compose / broadcast picker)
 * POST {action:"send"}      manual message to one customer (logged as OUT)
 * POST {action:"broadcast"} one message to many customers (logged as OUT, sequential)
 * POST {action:"read"}      mark a conversation read (clears the unread badge)
 * POST {action:"regen-verify-token"}  new webhook verify token (Meta webhook config)
 *
 * Automatic notifications (order placed / status change / OTP / forgot-password)
 * are wired through notifyWithBaileys() (free QR device → gateway → demo) and log
 * themselves into WaMessage — this route serves the inbox UI and the manual sends.
 */
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireAdmin, jsonError } from "@/lib/admin-auth";
import { getWhatsAppConfig, sendWhatsAppText, logWaMessage, type NotifyResult } from "@/lib/whatsapp-gateway";
import { sendWhatsAppMessage, getWhatsAppStatus } from "@/lib/whatsapp";
import { getSetting, setSetting } from "@/lib/settings";
import { parseStorePhotos } from "@/lib/cloudinary";

export const dynamic = "force-dynamic";

/** digits-only 10-digit India number, or "" */
function toPhone(v: string): string {
  const digits = (v || "").replace(/\D/g, "");
  const trimmed = digits.length > 10 && digits.startsWith("91") ? digits.slice(-10) : digits;
  return trimmed.length === 10 && /^[6-9]/.test(trimmed) ? trimmed : "";
}

/** Inbox send: the free QR device first when linked (it logs itself into the inbox),
 *  else the configured gateway chain (logged here). One WaMessage row per send. */
async function sendInboxText(phone: string, text: string): Promise<NotifyResult> {
  try {
    if (getWhatsAppStatus().status === "connected") {
      await sendWhatsAppMessage(phone, text);
      return { ok: true, demo: false, channel: "WHATSAPP", provider: "BAILEYS" };
    }
  } catch (e) {
    console.warn("[WA-CRM] QR device send failed → gateway chain:", e instanceof Error ? e.message : e);
  }
  const result = await sendWhatsAppText(phone, text);
  await logWaMessage({
    phone,
    body: text,
    kind: "text",
    status: result.ok ? (result.demo ? "DEMO" : "SENT") : "FAILED",
    provider: result.provider,
    error: result.error,
  });
  return result;
}

export async function GET(req: NextRequest) {
  const unauthorized = requireAdmin(req);
  if (unauthorized) return unauthorized;
  const url = req.nextUrl.searchParams;
  const view = url.get("view") || "status";

  try {
    if (view === "status") {
      const cfg = await getWhatsAppConfig();
      const [messages, unread, verifyToken] = await Promise.all([
        db.waMessage.count(),
        db.waMessage.count({ where: { direction: "IN", readAt: null } }),
        getSetting("wa_verify_token", ""),
      ]);
      const phoneCount = await db.customer.count({ where: { status: "APPROVED" } });
      return NextResponse.json({
        ok: true,
        enabled: cfg.enabled,
        provider: cfg.provider,
        phoneNumberId: cfg.phoneNumberId,
        baseUrl: cfg.baseUrl,
        hasToken: Boolean(cfg.token),
        otpTemplate: cfg.otpTemplate,
        orderTemplate: cfg.orderTemplate,
        statusTemplate: cfg.statusTemplate,
        messageCount: messages,
        unread,
        customersWithPhone: phoneCount,
        webhookUrl: "/api/wa/webhook",
        verifyToken,
        autoFlows: [
          { name: "Order placed → WhatsApp confirmation", wired: true },
          { name: "Order status change → WhatsApp update", wired: true },
          { name: "Forgot password → OTP on WhatsApp", wired: true },
          { name: "OTP login (passwordless, used by ERP customers)", wired: true },
        ],
      });
    }

    if (view === "conversations") {
      const q = (url.get("q") || "").trim().toLowerCase();
      const messages = await db.waMessage.findMany({
        orderBy: { createdAt: "desc" },
        take: 2000,
        include: { customer: { select: { id: true, name: true, shopName: true, city: true, tier: true, status: true, source: true, erpType: true } } },
      });
      // group by phone — newest first thread list
      const map = new Map<string, {
        phone: string; customerId: string | null; name: string; shopName: string;
        city: string; tier: string; status: string; source: string; erpType: string;
        lastBody: string; lastAt: string; lastDirection: string; lastStatus: string;
        unread: number; count: number;
      }>();
      for (const m of messages) {
        const key = m.phone;
        const existing = map.get(key);
        const unreadInc = m.direction === "IN" && !m.readAt ? 1 : 0;
        if (!existing) {
          map.set(key, {
            phone: m.phone,
            customerId: m.customerId,
            name: m.customer?.name ?? "",
            shopName: m.customer?.shopName ?? "",
            city: m.customer?.city ?? "",
            tier: m.customer?.tier ?? "",
            status: m.customer?.status ?? "",
            source: m.customer?.source ?? "",
            erpType: m.customer?.erpType ?? "",
            lastBody: m.body,
            lastAt: m.createdAt.toISOString(),
            lastDirection: m.direction,
            lastStatus: m.status,
            unread: unreadInc,
            count: 1,
          });
        } else {
          existing.count += 1;
          existing.unread += unreadInc;
          if (!existing.customerId && m.customerId) existing.customerId = m.customerId;
          if (!existing.name && m.customer?.name) existing.name = m.customer.name;
          if (!existing.shopName && m.customer?.shopName) existing.shopName = m.customer.shopName;
        }
      }
      let rows = [...map.values()];
      if (q) {
        rows = rows.filter((r) =>
          r.phone.includes(q.replace(/\D/g, "")) ||
          r.name.toLowerCase().includes(q) ||
          r.shopName.toLowerCase().includes(q) ||
          r.lastBody.toLowerCase().includes(q)
        );
      }
      return NextResponse.json({ ok: true, conversations: rows.slice(0, 200) });
    }

    if (view === "thread") {
      const phone = toPhone(url.get("phone") || "");
      if (!phone) return jsonError("Invalid phone");
      const [messages, customer] = await Promise.all([
        db.waMessage.findMany({ where: { phone }, orderBy: { createdAt: "asc" }, take: 300 }),
        db.customer.findFirst({
          where: { phone },
          select: { id: true, name: true, shopName: true, phone: true, city: true, tier: true, status: true, source: true, erpType: true, storePhotos: true },
        }),
      ]);
      return NextResponse.json({
        ok: true,
        phone,
        customer: customer
          ? {
              ...customer,
              storePhotos: parseStorePhotos(customer.storePhotos),
              erp: customer.source === "ERP",
            }
          : null,
        messages,
      });
    }

    if (view === "customers") {
      const q = (url.get("q") || "").trim().toLowerCase();
      const rows = await db.customer.findMany({
        where: { status: "APPROVED" },
        orderBy: { name: "asc" },
        select: { id: true, name: true, shopName: true, phone: true, city: true, tier: true, source: true, erpType: true },
      });
      const filtered = q
        ? rows.filter((r) => r.name.toLowerCase().includes(q) || r.shopName.toLowerCase().includes(q) || r.phone.includes(q.replace(/\D/g, "")))
        : rows;
      return NextResponse.json({ ok: true, rows: filtered.slice(0, 500) });
    }

    return jsonError("Unknown view");
  } catch (e) {
    return jsonError(e instanceof Error ? e.message.slice(0, 300) : "WA-CRM request failed", 500);
  }
}

export async function POST(req: NextRequest) {
  const unauthorized = requireAdmin(req);
  if (unauthorized) return unauthorized;
  let body: { action?: string; phone?: string; phones?: string[]; text?: string };
  try {
    body = await req.json();
  } catch {
    return jsonError("Invalid body");
  }
  const action = body.action || "";

  try {
    if (action === "send") {
      const phone = toPhone(body.phone || "");
      const text = (body.text || "").trim();
      if (!phone) return jsonError("Invalid phone number");
      if (!text) return jsonError("Type a message first");
      const result = await sendInboxText(phone, text);
      return NextResponse.json({ ok: result.ok, demo: result.demo, error: result.error ?? null });
    }

    if (action === "broadcast") {
      const text = (body.text || "").trim();
      if (!text) return jsonError("Type a message first");
      const phones = [...new Set((body.phones || []).map((p) => toPhone(p)).filter(Boolean))];
      if (phones.length === 0) return jsonError("Pick at least one customer");
      let sent = 0, failed = 0, demo = 0;
      const errors: string[] = [];
      for (const phone of phones) {
        const result = await sendInboxText(phone, text);
        if (result.ok) { sent += 1; if (result.demo) demo += 1; } else { failed += 1; if (result.error) errors.push(`${phone}: ${result.error}`); }
      }
      return NextResponse.json({ ok: true, sent, failed, demo, errors: errors.slice(0, 8) });
    }

    if (action === "read") {
      const phone = toPhone(body.phone || "");
      if (!phone) return jsonError("Invalid phone");
      await db.waMessage.updateMany({ where: { phone, direction: "IN", readAt: null }, data: { readAt: new Date() } });
      return NextResponse.json({ ok: true });
    }

    if (action === "regen-verify-token") {
      const token = `dmk_${crypto.randomUUID().replace(/-/g, "")}`;
      await setSetting("wa_verify_token", token);
      return NextResponse.json({ ok: true, verifyToken: token });
    }

    return jsonError("Unknown action");
  } catch (e) {
    return jsonError(e instanceof Error ? e.message.slice(0, 300) : "WA-CRM action failed", 500);
  }
}
