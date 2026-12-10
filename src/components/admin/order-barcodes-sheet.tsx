"use client";

/**
 * Order barcode label sheet — CLIENT component (customization needs inputs).
 *
 * SAME FEATURES AS THE BARCODE STUDIO (product labels): the owner types the
 * label identity once — company name (top), contact number + website (bottom,
 * side by side) — and picks where the SELLABLE price comes from:
 *   · Order price        → what the customer actually pays on this order line
 *   · Cost price / Tier 1-5 / Delivery rate → from the product catalog
 *   · × 1 / × 2 multiplier → chosen price × multiplier = printed price
 * Everything is saved on this device (the SAME storage key the Barcode Studio
 * uses), so the identity typed for product labels is reused on order labels.
 *
 * Label layout — identical on every size, all centered:
 *   ┌───────────────────────┬───┐
 *   │   <company name>      │ S │  ← custom top text
 *   │     [ BARCODE ]       │ R │
 *   │   <product name>      │ K │  ← product name BELOW the barcode
 *   │  ₹998   ₹599 (strike) │ · │  ← chosen price × multiplier BIG · MRP struck
 *   │  +91 93… · dmkmart.in │ · │  ← custom contact + website · SR + SKU strip
 *   └───────────────────────┴───┘
 *
 * PRINT COUNT — OWNER RULE: one label per PIECE, not per order line. A line of
 * qty 6 prints 6 labels; a PACK line (1 pack × 6 pieces) also prints 6. Switch
 * to "per line" to print exactly one label per order line instead.
 */
import { useEffect, useState } from "react";
import { Printer, Settings2 } from "lucide-react";
import { PrintButton } from "./print-button";

type LabelSize = "a4" | "50x25" | "50x38" | "40x30" | "30x20";

const SIZES: Record<Exclude<LabelSize, "a4">, { w: number; h: number; label: string }> = {
  "50x25": { w: 50, h: 25, label: "50 × 25 mm — standard dispatch label" },
  "50x38": { w: 50, h: 38, label: "50 × 38 mm — roomy label" },
  "40x30": { w: 40, h: 30, label: "40 × 30 mm — compact label" },
  "30x20": { w: 30, h: 20, label: "30 × 20 mm — micro label" },
};
const TOKEN_SIZES: LabelSize[] = ["a4", "50x25", "50x38", "40x30", "30x20"];

const XD_OPTIONS = [0.25, 0.375, 0.5] as const;

/** per-size type scale so the SAME layout works from 30×20 micro to 50×38 roomy */
const THERMAL_STYLE: Record<Exclude<LabelSize, "a4">, { brand: number; bar: number; name: number; sale: number; mrp: number; phone: number; strip: number }> = {
  "50x25": { brand: 2.7, bar: 8, name: 1.9, sale: 3.2, mrp: 2.1, phone: 1.9, strip: 1.7 },
  "50x38": { brand: 3.3, bar: 12, name: 2.5, sale: 4.2, mrp: 2.6, phone: 2.3, strip: 1.9 },
  "40x30": { brand: 2.8, bar: 10, name: 2.1, sale: 3.6, mrp: 2.3, phone: 2.0, strip: 1.8 },
  "30x20": { brand: 2.3, bar: 6, name: 1.6, sale: 2.7, mrp: 1.8, phone: 1.6, strip: 1.5 },
};

/** Where the printed price comes from — "orderPrice" is this order's own line price. */
type OrderPriceSource = "orderPrice" | "purchaseCost" | "tier1" | "tier2" | "tier3" | "tier4" | "tier5" | "deliveryRate";
const PRICE_SOURCES: { id: OrderPriceSource; label: string }[] = [
  { id: "orderPrice", label: "Order price (what the customer pays)" },
  { id: "purchaseCost", label: "Cost price" },
  { id: "tier1", label: "Tier 1 price" },
  { id: "tier2", label: "Tier 2 price" },
  { id: "tier3", label: "Tier 3 price" },
  { id: "tier4", label: "Tier 4 price (selling)" },
  { id: "tier5", label: "Tier 5 price" },
  { id: "deliveryRate", label: "Delivery rate" },
];
const MULTIFIERS = [1, 2] as const;

/** SHARED with the Barcode Studio — the owner types the label identity once. */
const LS_KEY = "dmk-barcode-label-settings";

export type OrderLine = {
  id: string;
  productId: string;
  sku: string;
  name: string;
  serialNo: number;
  unitPrice: number;
  qty: number;
  unitType: string;
  packQty: number;
  lineStatus: string;
};

export type ProductPrices = {
  mrp: number;
  dealerPrice: number;
  purchaseCost: number;
  tier1: number;
  tier2: number;
  tier3: number;
  tier4: number;
  tier5: number;
  deliveryRate: number;
};

export function OrderBarcodeSheet({
  order,
  items,
  products,
  defaultBrand,
  defaultPhone,
  initialSize,
  initialXd,
  generatedAt,
}: {
  order: { invoiceNo: string; customerName: string; phone: string; itemCount: number; nextDeliveryAt: string; status?: string };
  items: OrderLine[];
  products: Record<string, ProductPrices>;
  defaultBrand: string;
  defaultPhone: string;
  initialSize: LabelSize;
  initialXd: number;
  generatedAt: string;
}) {
  const [size, setSize] = useState<LabelSize>(initialSize);
  const [xd, setXd] = useState<number>(initialXd);
  // CUSTOM label identity + price rule (owner types these — saved on this device,
  // shared with the Barcode Studio so both label kinds print the same identity)
  const [labelName, setLabelName] = useState(defaultBrand);
  const [labelPhone, setLabelPhone] = useState(defaultPhone);
  const [labelSite, setLabelSite] = useState("");
  const [sourceId, setSourceId] = useState<OrderPriceSource>("orderPrice");
  const [multiplier, setMultiplier] = useState<number>(1);
  // OWNER RULE (default): one barcode per PIECE — qty 6 prints 6 labels, a
  // 1×6 pack prints 6 too. "Per line" prints one label per order line instead.
  const [perPiece, setPerPiece] = useState(true);
  // FINAL-CONFIRMED ORDER RULE: barcodes print for the lines that SHIP. On a
  // confirmed order the sheet defaults to ship-now lines only (next-delivery
  // planned lines excluded); "All lines" prints the planned ones too.
  const isConfirmed = order.status === "CONFIRMED";
  const [shipOnly, setShipOnly] = useState(isConfirmed);
  const [showSetup, setShowSetup] = useState(false);

  useEffect(() => {
    // restore the owner's saved label settings — shared with the Barcode Studio
    let saved: { labelName?: string; labelPhone?: string; labelSite?: string; sourceId?: string; multiplier?: number; perPiece?: boolean } = {};
    try { saved = JSON.parse(localStorage.getItem(LS_KEY) || "{}"); } catch { /* fresh device */ }
    if (saved.labelName) setLabelName(saved.labelName);
    if (saved.labelPhone) setLabelPhone(saved.labelPhone);
    if (saved.labelSite) setLabelSite(saved.labelSite);
    if (saved.sourceId && PRICE_SOURCES.some((s) => s.id === saved.sourceId)) setSourceId(saved.sourceId as OrderPriceSource);
    if (saved.multiplier === 1 || saved.multiplier === 2) setMultiplier(saved.multiplier);
    if (typeof saved.perPiece === "boolean") setPerPiece(saved.perPiece);
    if (!saved.labelSite && typeof window !== "undefined") setLabelSite(window.location.host);
  }, []);

  // persist label settings so the owner types them once (same key as the studio)
  useEffect(() => {
    if (!labelName && !labelPhone && !labelSite) return;
    localStorage.setItem(LS_KEY, JSON.stringify({ labelName, labelPhone, labelSite, sourceId, multiplier, perPiece }));
  }, [labelName, labelPhone, labelSite, sourceId, multiplier, perPiece]);

  const thermal = size !== "a4";
  const dim = thermal ? SIZES[size as Exclude<LabelSize, "a4">] : null;
  const ts = thermal ? THERMAL_STYLE[size as Exclude<LabelSize, "a4">] : null;

  const brand = labelName.trim() || defaultBrand;
  const footer = [labelPhone.trim(), labelSite.trim()].filter(Boolean).join(" · ");
  const invoiceDigits = order.invoiceNo.replace(/[^0-9A-Z]/g, "").slice(-8);

  // ship-now only (confirmed orders) → drop the NEXT_PLAN lines from the sheet
  const sheetLines = shipOnly && isConfirmed ? items.filter((it) => it.lineStatus !== "NEXT_PLAN") : items;

  const round2 = (n: number) => Math.round(n * 100) / 100;

  /** chosen price source × multiplier = the price printed on the label.
   *  "orderPrice" = the line's own selling price. Product-catalog sources fall
   *  back to the selling price when a tier column is 0 — the same rule the
   *  website's tier engine and the Barcode Studio use, so the label never
   *  prints ₹0 for a priced product. */
  const linePrice = (it: OrderLine) => {
    if (sourceId === "orderPrice") return round2((Number(it.unitPrice) || 0) * multiplier);
    const p = products[it.productId];
    if (!p) return round2((Number(it.unitPrice) || 0) * multiplier);
    const raw = Number((p as unknown as Record<string, number>)[sourceId]) || 0;
    const isTier = sourceId.startsWith("tier");
    const base = isTier && raw <= 0 ? Number(p.dealerPrice) || 0 : raw;
    return round2(base * multiplier);
  };
  const lineMrp = (it: OrderLine) => Number(products[it.productId]?.mrp) || 0;

  /** labels to print for one order line — per PIECE (qty, packs expanded) by
   *  default, one per line in "per line" mode. Never below 1. */
  const lineCopies = (it: OrderLine) => {
    const q = Math.max(1, Math.round(Number(it.qty) || 1));
    const packFactor = perPiece && (it.unitType || "").toUpperCase() === "PACK" ? Math.max(1, Math.round(Number(it.packQty) || 1)) : 1;
    return q * packFactor;
  };
  const totalLabels = sheetLines.reduce((s, it) => s + lineCopies(it), 0);

  const labels = sheetLines.flatMap((it, i) => {
    const sr = it.serialNo || i + 1;
    const code = `DMK${String(sr).padStart(3, "0")}${invoiceDigits}`;
    return Array.from({ length: lineCopies(it) }, (_v, c) => ({ it, sr, code, key: `${it.id}-${c}` }));
  });

  /** width available for the barcode inside a thermal label (mm) */
  const barFitMm = thermal ? dim!.w - 2 * 1.2 - 6.2 - 1.2 : 60;

  const printCss = `
    @media print {
      ${thermal
        ? `html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; }
           @page { size: ${dim!.w}mm ${dim!.h}mm; margin: 0; }
           .bc-label { break-after: page; width: ${dim!.w}mm; height: ${dim!.h}mm; overflow: hidden; }
           .bc-label:last-child { break-after: auto; }`
        : `@page { size: A4; margin: 10mm; }
           body { background: #fff; }
           .bc-card { page-break-inside: avoid; }`}
      .no-print { display: none !important; }
    }
    @media screen { body { background: #e5e7eb; padding: 20px 0; } }`;

  return (
    <div className={thermal ? "bg-white" : "mx-auto max-w-[900px] bg-white p-5 print:p-0"}>
      <style>{printCss}</style>

      {/* ── screen-only controls: customization + size switcher + print ── */}
      <div className="no-print mb-4 border-b border-gray-200 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-bold text-gray-700">
              Barcode labels · {order.invoiceNo} · {sheetLines.length} products → {totalLabels} labels ({perPiece ? "per piece" : "per line"}{isConfirmed ? `, ${shipOnly ? "ship-now lines" : "all lines"}` : ""}) · format <b>{size === "a4" ? "A4 sheet" : `${dim!.w}×${dim!.h} mm thermal`}</b>
            </p>
            <p className="text-[10px] text-gray-400">
              Every label: {brand} → barcode → product name → price ({PRICE_SOURCES.find((s) => s.id === sourceId)?.label} × {multiplier}) + MRP → {footer || brand} · SR + SKU sideways
            </p>
            {!isConfirmed && (
              <p className="mt-1 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-[10px] font-bold text-amber-800">
                This order is NOT confirmed yet — the sheet always matches the currently saved lines. Final barcodes: print here after the admin presses Confirm Order.
              </p>
            )}
            {isConfirmed && (
              <p className="mt-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2 py-1 text-[10px] font-bold text-emerald-800">
                ✓ Confirmed order — labels follow the FINAL confirmed list (admin edits included).
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {TOKEN_SIZES.map((s) => (
              <button
                key={s}
                onClick={() => setSize(s)}
                className={`rounded-full px-2.5 py-1 text-[10px] font-bold transition ${s === size ? "bg-black text-yellow-400" : "border border-gray-300 bg-white text-gray-600 hover:border-yellow-400"}`}
              >
                {s === "a4" ? "A4 sheet" : `${SIZES[s as Exclude<LabelSize, "a4">].w}×${SIZES[s as Exclude<LabelSize, "a4">].h}`}
              </button>
            ))}
            <span className="ml-1 text-[10px] font-bold text-gray-400">Barcodes per:</span>
            {[true, false].map((v) => (
              <button
                key={String(v)}
                onClick={() => setPerPiece(v)}
                title={v ? "One label per PIECE — qty 6 prints 6 labels (packs expanded)" : "One label per order line"}
                className={`rounded-full px-2.5 py-1 text-[10px] font-bold transition ${perPiece === v ? "bg-yellow-400 text-black" : "border border-gray-300 bg-white text-gray-600 hover:border-yellow-400"}`}
              >
                {v ? "Piece" : "Line"}
              </button>
            ))}
            {isConfirmed && (
              <>
                <span className="ml-1 text-[10px] font-bold text-gray-400">Lines:</span>
                {[true, false].map((v) => (
                  <button
                    key={String(v)}
                    onClick={() => setShipOnly(v)}
                    title={v ? "Only the lines that ship now (planned next-delivery lines excluded)" : "Include planned next-delivery lines too"}
                    className={`rounded-full px-2.5 py-1 text-[10px] font-bold transition ${shipOnly === v ? "bg-black text-yellow-400" : "border border-gray-300 bg-white text-gray-600 hover:border-yellow-400"}`}
                  >
                    {v ? "Ship now" : "All"}
                  </button>
                ))}
              </>
            )}
            {thermal && (
              <>
                <span className="ml-1 text-[10px] font-bold text-gray-400">X-dim:</span>
                {XD_OPTIONS.map((x) => (
                  <button
                    key={x}
                    onClick={() => setXd(x)}
                    title={x === 0.25 ? "300 dpi printers" : x === 0.375 ? "203 dpi desktop thermal (3 dots)" : "coarse / handheld scans"}
                    className={`rounded-full px-2.5 py-1 text-[10px] font-bold transition ${x === xd ? "bg-yellow-400 text-black" : "border border-gray-300 bg-white text-gray-600 hover:border-yellow-400"}`}
                  >
                    {x}mm
                  </button>
                ))}
              </>
            )}
            <button
              onClick={() => setShowSetup((v) => !v)}
              className="flex items-center gap-1.5 rounded-full border border-gray-300 bg-white px-2.5 py-1 text-[10px] font-bold text-gray-600 hover:border-yellow-400"
            >
              <Settings2 className="h-3 w-3" /> Customize
            </button>
            <PrintButton label="Print Labels" />
          </div>
        </div>

        {/* customization panel — same fields as the Barcode Studio, saved on this device */}
        {showSetup && (
          <div className="mt-3 rounded-xl border-2 border-yellow-300 bg-yellow-50 p-3">
            <p className="text-xs font-bold text-gray-900">Label content (custom)</p>
            <p className="mb-2 text-[10px] text-gray-500">
              Type anything — the name, number and website print exactly as written. Saved on this device and shared with the Barcode Studio (product labels).
            </p>
            <div className="grid gap-2 md:grid-cols-3">
              <label className="block">
                <span className="text-[10px] font-bold uppercase tracking-wide text-gray-500">Company name (top of label)</span>
                <input value={labelName} onChange={(e) => setLabelName(e.target.value)} placeholder="DMK Mart" className="mt-0.5 h-8 w-full rounded-lg border px-2 text-xs outline-none focus:border-yellow-400" />
              </label>
              <label className="block">
                <span className="text-[10px] font-bold uppercase tracking-wide text-gray-500">Contact number (bottom)</span>
                <input value={labelPhone} onChange={(e) => setLabelPhone(e.target.value)} placeholder="+91 93095 75173" className="mt-0.5 h-8 w-full rounded-lg border px-2 text-xs outline-none focus:border-yellow-400" />
              </label>
              <label className="block">
                <span className="text-[10px] font-bold uppercase tracking-wide text-gray-500">Website (beside number)</span>
                <input value={labelSite} onChange={(e) => setLabelSite(e.target.value)} placeholder="www.dmkmart.in" className="mt-0.5 h-8 w-full rounded-lg border px-2 text-xs outline-none focus:border-yellow-400" />
              </label>
              <label className="block">
                <span className="text-[10px] font-bold uppercase tracking-wide text-gray-500">Price source</span>
                <select value={sourceId} onChange={(e) => setSourceId(e.target.value as OrderPriceSource)} className="mt-0.5 h-8 w-full rounded-lg border bg-white px-2 text-xs outline-none focus:border-yellow-400">
                  {PRICE_SOURCES.map((s) => (<option key={s.id} value={s.id}>{s.label}</option>))}
                </select>
              </label>
              <div className="flex items-end gap-1.5 pb-0.5">
                <span className="text-[10px] font-bold uppercase tracking-wide text-gray-500">Multiply ×</span>
                {MULTIFIERS.map((m) => (
                  <button
                    key={m}
                    onClick={() => setMultiplier(m)}
                    className={`rounded-full px-3 py-1 text-[11px] font-bold ${multiplier === m ? "bg-black text-yellow-400" : "border text-gray-600 hover:border-yellow-400"}`}
                  >
                    {m}
                  </button>
                ))}
                <span className="text-[10px] text-gray-500">selected price × {multiplier} = printed price</span>
              </div>
            </div>
          </div>
        )}
      </div>

      {thermal ? (
        /* ── thermal labels — one per page, exact mm, edge-to-edge, all centered ── */
        <div>
          {labels.map(({ it, sr, code, key }) => {
            const price = linePrice(it);
            const mrp = lineMrp(it);
            return (
              <div key={key} className="bc-label relative mx-auto flex overflow-hidden border border-dashed border-gray-300 print:border-0 print:border-none"
                style={{ width: `${dim!.w}mm`, height: `${dim!.h}mm`, padding: "1.2mm", gap: "0.8mm" }}>
                {/* main centered column: brand → barcode → product name → price+MRP → contact+website */}
                <div className="flex min-w-0 flex-1 flex-col items-center justify-between text-center">
                  <p className="font-black uppercase leading-none tracking-wide" style={{ fontSize: `${ts!.brand}mm` }}>{brand}</p>
                  <div className="flex justify-center" style={{ marginTop: "0.4mm" }}>
                    <OrderBarcode value={code} xd={xd} barHeightMm={ts!.bar} compact fitMm={barFitMm} />
                  </div>
                  {/* product name — BELOW the barcode, ABOVE the price */}
                  <p className="w-full truncate font-bold leading-none" style={{ fontSize: `${ts!.name}mm` }} title={it.name}>{it.name}</p>
                  {/* chosen price big · MRP smaller with strikethrough */}
                  <p className="flex items-baseline justify-center gap-1 leading-none" style={{ marginTop: "0.4mm" }}>
                    <span className="font-black" style={{ fontSize: `${ts!.sale}mm` }}>{inr(price)}</span>
                    {mrp > price && (
                      <span className="font-medium text-gray-500 line-through" style={{ fontSize: `${ts!.mrp}mm` }}>{inr(mrp)}</span>
                    )}
                  </p>
                  <p className="font-semibold leading-none" style={{ fontSize: `${ts!.phone}mm`, marginTop: "0.4mm" }}>{footer || brand}</p>
                </div>
                {/* sideways strip: SKU + order serial number (SR) — reads top→bottom */}
                <div className="flex shrink-0 items-center justify-center border-l border-dashed border-gray-400 print:border-gray-400" style={{ width: "5.4mm" }}>
                  <span
                    className="whitespace-nowrap font-mono font-bold leading-none text-gray-800"
                    style={{ writingMode: "vertical-rl", fontSize: `${ts!.strip}mm` }}
                  >
                    SR {String(sr).padStart(3, "0")} · {it.sku}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* ── A4 sticker sheet — order header + per-line labels in the SAME layout ── */
        <>
          {/* order header label */}
          <div className="mb-4 rounded-xl border-2 border-black p-4 text-center">
            <p className="text-lg font-black uppercase">{brand}{footer ? ` · ${footer}` : ""}</p>
            <p className="text-[11px] text-gray-600">ORDER {order.invoiceNo} · {order.customerName} · {order.phone} · {totalLabels} labels ({sheetLines.length} products{isConfirmed && shipOnly ? " — ship now" : ""})</p>
            <div className="mt-2 flex justify-center"><OrderBarcode value={`DMK${invoiceDigits}`} xd={xd} barHeightMm={12} /></div>
          </div>

          {/* per-line labels — identical layout to the thermal rolls, centered */}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 print:grid-cols-3 print:gap-2">
            {labels.map(({ it, sr, code, key }) => {
              const price = linePrice(it);
              const mrp = lineMrp(it);
              return (
                <div key={key} className={`bc-card relative flex overflow-hidden rounded-xl border-2 ${it.lineStatus === "NEXT_PLAN" ? "border-dashed border-blue-400 bg-blue-50" : "border-black"}`}>
                  <div className="flex min-w-0 flex-1 flex-col items-center justify-between gap-0.5 p-2 text-center">
                    <p className="text-[13px] font-black uppercase tracking-wide">{brand}</p>
                    <div className="flex w-full justify-center px-1"><OrderBarcode value={code} xd={xd} barHeightMm={10} compact fitMm={54} /></div>
                    {/* product name — BELOW the barcode, ABOVE the price */}
                    <p className="w-full truncate text-[11px] font-bold leading-tight" title={it.name}>{it.name}</p>
                    <p className="flex items-baseline justify-center gap-1.5 leading-none">
                      <span className="text-[15px] font-black">{inr(price)}</span>
                      {mrp > price && <span className="text-[10px] font-medium text-gray-500 line-through">{inr(mrp)}</span>}
                    </p>
                    <p className="text-[9px] font-semibold">{footer || brand}</p>
                    {it.lineStatus === "NEXT_PLAN" && (
                      <p className="rounded bg-blue-100 px-1.5 py-0.5 text-[8px] font-black text-blue-700">NEXT DELIVERY{order.nextDeliveryAt ? ` · ${order.nextDeliveryAt}` : ""}</p>
                    )}
                  </div>
                  {/* sideways strip: SKU + order serial (SR) */}
                  <div className="flex w-[9mm] shrink-0 items-center justify-center border-l border-dashed border-gray-400">
                    <span className="whitespace-nowrap font-mono text-[9px] font-bold leading-none text-gray-800" style={{ writingMode: "vertical-rl" }}>
                      SR {String(sr).padStart(3, "0")} · {it.sku}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          <p className="mt-4 text-center text-[9px] text-gray-400">
            {brand} · {footer || defaultPhone} · Scannable Code39 labels — order {order.invoiceNo} · generated {generatedAt}
          </p>
        </>
      )}
    </div>
  );
}

function inr(n: number) {
  return "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 });
}

/**
 * Inline Code39 SVG (self-contained, no deps) —
 * THERMAL-PRINTER SPEC: the symbol is drawn 1:1 in REAL millimetres.
 *   xd          X-dimension (narrow bar width) in mm — 0.25 / 0.375 / 0.5.
 *               0.375mm = exactly 3 dots on a 203dpi desktop thermal printer,
 *               0.25mm = 3 dots at 300dpi — bars land on whole printer dots.
 *   barHeightMm bar height in mm (>=6mm so handheld laser scanners read it).
 *   fitMm       optional max width in mm — when the symbol would overflow the
 *               label the X-dimension shrinks so the WHOLE symbol still prints
 *               1:1 crisp (no browser px scaling).
 * The 12-bit per-char patterns are run-length encodings ("11" = wide element,
 * 2 modules -> 2:1 wide:narrow, inside the Code39 spec's 2:1-3:1 ratio range).
 * Every label keeps a >=10x module quiet zone per side.
 */
function OrderBarcode({ value, xd, barHeightMm = 10, compact = false, fitMm }: { value: string; xd: number; barHeightMm?: number; compact?: boolean; fitMm?: number }) {
  const CODE39: Record<string, string> = {
    "0": "101001101101", "1": "110100101011", "2": "101100101011", "3": "110110010101",
    "4": "101001101011", "5": "110100110101", "6": "101100110101", "7": "101001011011",
    "8": "110100101101", "9": "101100101101", A: "110101001011", B: "101101001011",
    C: "110110100101", D: "101011001011", E: "110101100101", F: "101101100101",
    G: "101010011011", H: "110101001101", I: "101101001101", J: "101011001101",
    K: "110101010011", L: "101101010011", M: "110110101001", N: "101011010011",
    O: "110101101001", P: "101101101001", Q: "101010110011", R: "110101011001",
    S: "101101011001", T: "101011011001", U: "110010101011", V: "100110101011",
    W: "110011010101", X: "100101101011", Y: "110010110101", Z: "100110110101",
    "-": "100101011011",
  };
  const raw = `*${value.replace(/[^0-9A-Z-]/g, "")}*`;
  // whole symbol as a run-length stream: char patterns joined by a 1-module
  // inter-character gap; runs of identical bits = elements (width = run length)
  const bits = raw.split("").map((c) => CODE39[c] || CODE39["-"]).join("0");
  const QUIET = 10; // quiet zone in modules (spec: >=10x)
  const totalModules = QUIET * 2 + bits.length;
  // auto-fit: shrink the X-dimension so the full symbol (quiet zones included)
  // fits the available label width while every bar stays 1:1 mm on paper
  const effXd = fitMm && totalModules * xd > fitMm ? fitMm / totalModules : xd;
  const runs: Array<{ x: number; w: number }> = [];
  let cursor = QUIET;
  let i = 0;
  while (i < bits.length) {
    let j = i;
    while (j < bits.length && bits[j] === bits[i]) j++;
    if (bits[i] === "1") runs.push({ x: cursor, w: j - i });
    cursor += j - i;
    i = j;
  }
  const widthMm = totalModules * effXd;
  const textMm = compact ? 0 : 3.2;
  const heightMm = barHeightMm + textMm;
  return (
    <svg
      width={`${widthMm}mm`}
      height={`${heightMm}mm`}
      viewBox={`0 0 ${widthMm} ${heightMm}`}
      role="img"
      aria-label={`Barcode ${value}`}
      style={{ display: "block" }}
    >
      <rect width={widthMm} height={heightMm} fill="#fff" />
      {runs.map((r, k) => (
        <rect key={k} x={r.x * effXd} y={0} width={r.w * effXd} height={barHeightMm} fill="#000" />
      ))}
      {!compact && (
        <text
          x={widthMm / 2}
          y={heightMm - 0.4}
          textAnchor="middle"
          fontSize="2.4"
          fontFamily="monospace"
          fill="#000"
        >
          {raw.replaceAll("*", "")}
        </text>
      )}
    </svg>
  );
}
