/**
 * /admin/orders/[id]/barcodes?token=... — printable barcode labels for an order.
 *
 * Server wrapper: verifies the admin token, loads the order + per-product price
 * sources, then hands everything to <OrderBarcodeSheet> (client) which renders
 * the OWNER-CUSTOMIZABLE label sheet — same features as the Barcode Studio:
 *   · custom company name (top of label)
 *   · custom contact number + website link (bottom, side by side)
 *   · price source selector (order price / cost price / tier 1-5 / delivery
 *     rate) × 1|2 multiplier = the printed price, MRP struck beside it
 *   · SR + SKU printed sideways in the right strip
 *   · formats: A4 sticker sheet or 50×25 / 50×38 / 40×30 / 30×20 mm thermal
 *     rolls (one label per page, exact mm, zero margins), X-dimension options.
 * The customization is saved on the admin's device (shared with the Barcode
 * Studio), so product labels and order labels always print the same identity.
 */
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { verifyToken } from "@/lib/admin-auth";
import { OrderBarcodeSheet, type ProductPrices } from "@/components/admin/order-barcodes-sheet";
import { istDateTime } from "@/lib/ist";

export const dynamic = "force-dynamic";

const TOKEN_SIZES = ["a4", "50x25", "50x38", "40x30", "30x20"];
const XD_OPTIONS = [0.25, 0.375, 0.5];

export default async function BarcodeSheetPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ token?: string; size?: string; xd?: string }>;
}) {
  const { token, size: sizeParam, xd: xdParam } = await searchParams;
  if (!verifyToken(token)) {
    return <p className="p-10 text-center text-sm text-red-500">Unauthorized — open from the admin Orders module.</p>;
  }
  const { id } = await params;
  const order = await db.order.findUnique({ where: { id }, include: { items: { orderBy: { serialNo: "asc" } } } });
  if (!order) notFound();

  const firmPhoneSetting = await db.setting.findUnique({ where: { key: "firm_phone" } });

  // per-product price sources for the label price selector (cost / tiers / delivery)
  const productIds = [...new Set(order.items.map((it) => it.productId))];
  const productRows = await db.product.findMany({
    where: { id: { in: productIds } },
    select: {
      id: true, mrp: true, dealerPrice: true, purchaseCost: true,
      tier1: true, tier2: true, tier3: true, tier4: true, tier5: true,
      deliveryRate: true,
    },
  });
  const priceById: Record<string, ProductPrices> = {};
  for (const p of productRows) {
    priceById[p.id] = {
      mrp: p.mrp,
      dealerPrice: p.dealerPrice,
      purchaseCost: p.purchaseCost,
      tier1: p.tier1,
      tier2: p.tier2,
      tier3: p.tier3,
      tier4: p.tier4,
      tier5: p.tier5,
      deliveryRate: p.deliveryRate,
    };
  }

  const size = TOKEN_SIZES.includes(sizeParam ?? "") ? (sizeParam as "a4" | "50x25" | "50x38" | "40x30" | "30x20") : "a4";
  const xdNum = Number(xdParam);
  const xd = (XD_OPTIONS as number[]).includes(xdNum) ? xdNum : 0.375;

  return (
    <OrderBarcodeSheet
      order={{
        invoiceNo: order.invoiceNo,
        customerName: order.customerName,
        phone: order.phone,
        itemCount: order.items.length,
        nextDeliveryAt: order.nextDeliveryAt,
        // drives the ship-now-only default + the confirmed/pending banner
        status: order.status,
      }}
      items={order.items.map((it) => ({
        id: it.id,
        productId: it.productId,
        sku: it.sku,
        name: it.name,
        serialNo: it.serialNo,
        unitPrice: it.unitPrice,
        qty: it.qty,
        unitType: it.unitType,
        packQty: it.packQty,
        lineStatus: it.lineStatus,
      }))}
      products={priceById}
      // OWNER RULE: the fallback identity is always the DMK Mart brand + phone
      // (never any ERP firm name) — the owner can override both in Customize.
      defaultBrand="DMK Mart"
      defaultPhone={firmPhoneSetting?.value || "+91 93095 75173"}
      initialSize={size}
      initialXd={xd}
      generatedAt={istDateTime(new Date())}
    />
  );
}
