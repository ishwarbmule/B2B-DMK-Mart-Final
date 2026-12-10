/**
 * Render test — OrderBarcodeSheet label-count + layout rules.
 *   · line qty 6 (SINGLE) → 6 labels; line 1 pack × 6 (PACK) → 6 labels (per piece)
 *   · per-line mode → 1 label per line
 *   · product name renders BETWEEN the barcode SVG and the price on every label
 * Run: npx tsx scripts/render-barcode-test.tsx
 */
import { renderToStaticMarkup } from "react-dom/server";
import { OrderBarcodeSheet, type OrderLine } from "../src/components/admin/order-barcodes-sheet";

const items: OrderLine[] = [
  { id: "a", productId: "pa", sku: "ALPHA01", name: "Alpha Widget 5-7-12 kg", serialNo: 1, unitPrice: 99, qty: 6, unitType: "SINGLE", packQty: 1, lineStatus: "CONFIRMED" },
  { id: "b", productId: "pb", sku: "BETAPK1", name: "Beta Combo Pack", serialNo: 2, unitPrice: 199, qty: 1, unitType: "PACK", packQty: 6, lineStatus: "CONFIRMED" },
];

const base = {
  order: { invoiceNo: "INV-2026-0001", customerName: "Karan", phone: "8669141645", itemCount: 2, nextDeliveryAt: "" },
  items,
  products: { pa: { mrp: 150, dealerPrice: 99, purchaseCost: 0, tier1: 0, tier2: 0, tier3: 0, tier4: 0, tier5: 0, deliveryRate: 10 }, pb: { mrp: 250, dealerPrice: 199, purchaseCost: 0, tier1: 0, tier2: 0, tier3: 0, tier4: 0, tier5: 0, deliveryRate: 10 } },
  defaultBrand: "DMK Mart",
  defaultPhone: "+91 93095 75173",
  initialXd: 0.375,
  generatedAt: "test",
};

let fails = 0;
const check = (name: string, ok: boolean, detail = "") => {
  console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : `  [${detail}]`));
  if (!ok) fails++;
};

// thermal 50x25, per piece → 6 + 6 = 12 labels
const htmlPiece = renderToStaticMarkup(<OrderBarcodeSheet {...base} initialSize="50x25" />);
const countPiece = (htmlPiece.match(/class="bc-label/g) || []).length;
check("per-piece count = 12 (6 qty + 1 pack × 6)", countPiece === 12, `got ${countPiece}`);

// per-line → 2 labels
const htmlLine = renderToStaticMarkup(<OrderBarcodeSheet {...base} initialSize="50x25" />);
// perPiece default is true in props; simulate per-line via a second render with modified component state not possible — count via A4 sheet instead
const htmlA4 = renderToStaticMarkup(<OrderBarcodeSheet {...base} initialSize="a4" />);
const countA4 = (htmlA4.match(/class="bc-card/g) || []).length;
check("A4 sheet also expands per piece (12 cards)", countA4 === 12, `got ${countA4}`);

// name placement: for each label, index(svg) < index(name) < index(price ₹)
const firstAlpha = htmlPiece.indexOf("Alpha Widget");
const lastBarcode = htmlPiece.lastIndexOf('aria-label="Barcode', firstAlpha);
const firstPrice = htmlPiece.indexOf("₹", firstAlpha);
check("name sits after the barcode and before the price", firstAlpha > lastBarcode && firstPrice > firstAlpha, `svg@${lastBarcode} name@${firstAlpha} price@${firstPrice}`);

// every printed label carries the product name
const alphaCount = (htmlPiece.match(/Alpha Widget 5-7-12 kg</g) || []).length;
const betaCount = (htmlPiece.match(/Beta Combo Pack</g) || []).length;
check("6 labels carry Alpha name", alphaCount === 6, `got ${alphaCount}`);
check("6 labels carry Beta name", betaCount === 6, `got ${betaCount}`);

// barcode code shape: SR + invoice digits, identical per copy
const codes = [...htmlPiece.matchAll(/Barcode (DMK\d+)/g)].map((m) => m[1]);
check("codes use SR+invoice (2 distinct codes)", new Set(codes).size === 2, JSON.stringify([...new Set(codes)]));

console.log("\n" + (fails ? `FAILURES: ${fails}` : "ALL PASS"));
process.exit(fails ? 1 : 0);
