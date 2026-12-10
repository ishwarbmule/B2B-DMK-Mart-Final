/**
 * POST /api/admin/orders/[id]/pdf — upload the order document exported from the
 * OTHER ERP SOFTWARE (a PDF file) and attach it to the order.
 *   · multipart/form-data with a `file` field — application/pdf only, ≤ 8 MB
 *   · stored on Cloudinary as a RAW file (dmk-mart/order-pdfs), the secure URL
 *     is saved on the order (erpPdfUrl / erpPdfName / erpPdfAt)
 *   · DELETE clears the attachment
 * After uploading, the admin can press "Send PDF" in the Orders module — the
 * orders-flow `send-pdf` action messages the buyer with the download link.
 * Super Admin only.
 */
import { NextRequest, NextResponse } from "next/server";
import { createHash } from "crypto";
import { db } from "@/lib/db";
import { requireAdmin, jsonError } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

const MAX_BYTES = 8 * 1024 * 1024;

function cloudinaryCreds() {
  const cloud = process.env.CLOUDINARY_CLOUD_NAME || "";
  const key = process.env.CLOUDINARY_API_KEY || "";
  const secret = process.env.CLOUDINARY_API_SECRET || "";
  return { cloud, key, secret };
}

async function loadOrder(id: string) {
  return db.order.findUnique({ where: { id }, select: { id: true, invoiceNo: true } });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const unauthorized = requireAdmin(req);
  if (unauthorized) return unauthorized;
  const { id } = await params;
  const order = await loadOrder(id);
  if (!order) return jsonError("Order not found", 404);

  const { cloud, key, secret } = cloudinaryCreds();
  if (!cloud || !key || !secret) {
    return jsonError("Cloudinary is not configured (CLOUDINARY_* env vars missing).", 500);
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return jsonError("Expected multipart/form-data with a `file` field.", 400);
  }
  const file = form.get("file");
  if (!(file instanceof File)) return jsonError("Missing file field.", 400);
  const isPdf = file.type === "application/pdf" || (file.name || "").toLowerCase().endsWith(".pdf");
  if (!isPdf) return jsonError("Only PDF files are accepted (export the order from your ERP software as PDF).", 400);
  if (file.size > MAX_BYTES) return jsonError("PDF is larger than 8 MB.", 400);

  const folder = "dmk-mart/order-pdfs";
  const safeBase = order.invoiceNo.replace(/[^0-9A-Za-z_-]/g, "-").slice(0, 60) || order.id;
  const publicId = `${safeBase}-${Date.now()}`;
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHash("sha1")
    .update(`folder=${folder}&public_id=${publicId}&timestamp=${timestamp}${secret}`)
    .digest("hex");

  const upload = new FormData();
  upload.append("file", file, file.name || "order.pdf");
  upload.append("api_key", key);
  upload.append("timestamp", String(timestamp));
  upload.append("folder", folder);
  upload.append("public_id", publicId);
  upload.append("signature", signature);

  let result: { secure_url?: string; error?: { message?: string } };
  try {
    const res = await fetch(`https://api.cloudinary.com/v1_1/${cloud}/raw/upload`, {
      method: "POST",
      body: upload,
    });
    result = await res.json();
    if (!res.ok || !result.secure_url) {
      return jsonError(result.error?.message || `Cloudinary upload failed (${res.status})`, 502);
    }
  } catch {
    return jsonError("Could not reach Cloudinary. Check network/firewall.", 502);
  }

  const name = (file.name || `${order.invoiceNo}.pdf`).slice(0, 120);
  const updated = await db.order.update({
    where: { id: order.id },
    data: { erpPdfUrl: result.secure_url, erpPdfName: name, erpPdfAt: new Date() },
  });
  await db.activityLog.create({
    data: { action: "UPLOAD", entity: "order", entityId: order.id, detail: `ERP order PDF attached to ${order.invoiceNo}: ${name}`, user: "Super Admin" },
  });
  return NextResponse.json({ ok: true, url: updated.erpPdfUrl, name: updated.erpPdfName, bytes: file.size });
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const unauthorized = requireAdmin(req);
  if (unauthorized) return unauthorized;
  const { id } = await params;
  const order = await loadOrder(id);
  if (!order) return jsonError("Order not found", 404);
  await db.order.update({
    where: { id: order.id },
    data: { erpPdfUrl: "", erpPdfName: "", erpPdfAt: null },
  });
  await db.activityLog.create({
    data: { action: "DELETE", entity: "order", entityId: order.id, detail: `ERP order PDF removed from ${order.invoiceNo}`, user: "Super Admin" },
  });
  return NextResponse.json({ ok: true });
}
