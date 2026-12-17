/** One-off: make the test customer's data look like REAL production data
 *  (full profile, store photo, confirmed order with items) to reproduce the
 *  /account client-side crash. */
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();
const PHONE = "9812300000";

const cust = await db.customer.findUnique({ where: { phone: PHONE } });
if (!cust) throw new Error("test customer missing — run make-test-customer.mjs first");

await db.customer.update({
  where: { id: cust.id },
  data: {
    name: "Ramesh Traders",
    shopName: "Ramesh Kirana & General Stores",
    email: "ramesh@example.com",
    gstin: "27ABCDE1234F1Z5",
    address: "Shop 12, Market Road",
    city: "Mumbai",
    pincode: "400001",
    storePhotos: JSON.stringify(["https://res.cloudinary.com/demo/image/upload/sample.jpg"]),
    lat: 19.076,
    lng: 72.8777,
    geoSource: "GPS",
  },
});

// minimal category chain → product
const top = await db.topCategory.upsert({ where: { name: "TestTop" }, update: {}, create: { name: "TestTop" } });
const mid = await db.midCategory.upsert({ where: { topId_name: { topId: top.id, name: "TestMid" } }, update: {}, create: { name: "TestMid", topId: top.id } });
const end = await db.endCategory.upsert({ where: { midId_name: { midId: mid.id, name: "TestEnd" } }, update: {}, create: { name: "TestEnd", midId: mid.id } });

let product = await db.product.findFirst({ where: { sku: "TEST-PLATE-01" } });
product ??= await db.product.create({
  data: {
    sku: "TEST-PLATE-01",
    slug: "test-plate-01",
    name: "Milton Dinner Plate Set",
    topId: top.id,
    midId: mid.id,
    endId: end.id,
    mrp: 150,
    dealerPrice: 95,
    packQty: 6,
  },
});

const existingOrder = await db.order.findFirst({ where: { customerId: cust.id } });
if (!existingOrder) {
  await db.order.create({
    data: {
      invoiceNo: "INV-2026-TEST01",
      customerId: cust.id,
      customerName: cust.shopName || "Ramesh Traders",
      customerType: cust.customerType,
      priceTier: "tier2",
      phone: PHONE,
      addressLine: "Shop 12, Market Road",
      city: "Mumbai",
      pincode: "400001",
      itemTotal: 570,
      grandTotal: 672.6,
      status: "CONFIRMED",
      shippingStatus: "DISPATCHED",
      confirmedAt: new Date(),
      warehouseId: (await db.warehouse.findFirst({ where: { code: "TEST01" } }))?.id ?? "",
      items: {
        create: [
          { productId: product.id, sku: product.sku, name: product.name, unitType: "PACK", packQty: 6, qty: 1, pieces: 6, unitPrice: 95, gst: 18, total: 112.1 },
          { productId: product.id, sku: product.sku, name: product.name, unitType: "SINGLE", packQty: 1, qty: 5, pieces: 5, unitPrice: 100, gst: 18, total: 590 },
        ],
      },
    },
  });
}
console.log("realistic data ready for", PHONE);
await db.$disconnect();
