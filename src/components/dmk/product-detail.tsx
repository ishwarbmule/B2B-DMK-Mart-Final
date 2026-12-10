"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { BadgeCheck, Flame, Minus, Package, Plus, ShoppingCart, Star, Store, TrendingUp, Truck, Warehouse, Zap } from "lucide-react";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import { useCartStore, formatINR, lineKey, unitPriceFor } from "@/lib/store";
import { useHydrated } from "@/hooks/use-hydrated";
import { discountPct, type DProduct } from "@/lib/types";
import { useCustomerSession, currentTier } from "@/lib/customer-client";
import { deliveryUnitPrice, type Fulfillment } from "@/lib/pricing";
import { customerAuthHeaders } from "@/lib/customer-session";
import { toCartItem, ProductCard, QtyInput, StockDot } from "./product-card";

export function ProductDetail({ p, related }: { p: DProduct; related: DProduct[] }) {
  const hydrated = useHydrated();
  const router = useRouter();
  const addItem = useCartStore((s) => s.addItem);
  const openCart = useCartStore((s) => s.openCart);
  const items = useCartStore((s) => s.items);
  const cartFulfillment = useCartStore((s) => s.fulfillment);
  const setCartFulfillment = useCartStore((s) => s.setFulfillment);
  // session load (cart pricing follows the buyer's tier server-side); no tier UI here —
  // the owner does not want tier/slab labels on customer pages
  useEffect(() => { useCustomerSession.getState().load(); }, []);
  const [qty, setQty] = useState(1);
  const [imgIdx, setImgIdx] = useState(0);
  // Fulfilment selection — the PICKUP / DELIVERY pricing cards are the selector:
  // tapping one reprices this page (buy box, cards, cart line) and the cart + checkout follow.
  const [mode, setMode] = useState<Fulfillment>("DELIVERY");
  useEffect(() => { if (hydrated) setMode(cartFulfillment); }, [cartFulfillment, hydrated]);
  const pickMode = (m: Fulfillment) => { setMode(m); setCartFulfillment(m); };

  // A⑧ — the pricing section carries the PICKUP WAREHOUSE selector: the buyer sees
  // WHICH godown they collect from (their /choose-warehouse pick, dmk_wh cookie) and
  // can switch it right here — pickup copy, cart and checkout all follow the cookie.
  type WhOpt = { id: string; name: string; city: string; isDefault: boolean };
  const [whs, setWhs] = useState<WhOpt[]>([]);
  const [whId, setWhId] = useState("");
  useEffect(() => {
    const m = document.cookie.match(/(?:^|;\s*)dmk_wh=([^;]*)/);
    setWhId(m ? decodeURIComponent(m[1]) : "");
    fetch("/api/catalog")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setWhs(d?.warehouses ?? []))
      .catch(() => {});
  }, []);
  const chosenWh = whs.find((w) => w.id === whId) ?? null;
  const changeWh = async (id: string) => {
    setWhId(id);
    try {
      const token = typeof window !== "undefined" ? window.localStorage.getItem("dmk-customer-token") ?? window.sessionStorage.getItem("dmk-customer-token") : null;
      const res = await fetch("/api/auth/select-warehouse", {
        method: "POST",
        headers: { "content-type": "application/json", ...(token ? { "x-customer-token": token } : {}) },
        body: JSON.stringify({ warehouseId: id }),
      });
      if (!res.ok) throw new Error("Could not switch warehouse");
      const w = whs.find((x) => x.id === id);
      toast.success(`Pickup warehouse set to ${w?.name ?? "the chosen godown"}`);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not switch warehouse");
    }
  };

  // PERSONALIZED PRICE SYNC — the ISR shell ships the RAW catalog columns; this
  // buyer's real payload (tier swaps, the admin's customer-wide pricing rule,
  // per-product pins) comes from /api/products. Swapping the price columns in
  // keeps the buy box, add-to-cart and cart lines at exactly the quoted price.
  const [live, setLive] = useState<Partial<DProduct> | null>(null);
  useEffect(() => {
    fetch(`/api/products?id=${p.id}`, { headers: customerAuthHeaders(), cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const hit = d?.products?.[0];
        if (hit) setLive({
          tier1: hit.tier1, tier2: hit.tier2, tier3: hit.tier3, tier4: hit.tier4, tier5: hit.tier5,
          deliveryRate: hit.deliveryRate,
          ...(hit.locPrice ? { locPrice: hit.locPrice } : {}),
          // HIDDEN RATE MODES — "no pickup pricing showing" / "no delivery pricing
          // showing": the admin switched a rate off for this buyer (all brands &
          // products); the matching mode card disappears from this buy box
          ...(hit.pickupHidden ? { pickupHidden: true } : {}),
          ...(hit.deliveryHidden ? { deliveryHidden: true } : {}),
        });
      })
      .catch(() => {});
  }, [p.id]);
  const pp = live ? { ...p, ...live } : p;

  // HIDDEN RATE MODES — "no pickup pricing showing" / "no delivery pricing showing".
  // The admin can switch an entire rate off for this buyer (all brands & products):
  // the hidden mode card disappears below, a selection of the hidden mode falls back
  // to the rate this buyer CAN see, and if BOTH are hidden the page shows
  // "Prices on request" with ordering disabled (the orders API refuses those too).
  const sessionCustomer = useCustomerSession((s) => s.customer);
  const pickupOff = !!pp.pickupHidden || !!sessionCustomer?.pickupHidden;
  const deliveryOff = !!pp.deliveryHidden || !!sessionCustomer?.deliveryHidden;
  const bothHidden = pickupOff && deliveryOff;
  useEffect(() => {
    if (!hydrated || bothHidden) return;
    if (cartFulfillment === "PICKUP" && pickupOff && !deliveryOff) pickMode("DELIVERY");
    else if (cartFulfillment === "DELIVERY" && deliveryOff && !pickupOff) pickMode("PICKUP");
  }, [hydrated, cartFulfillment, pickupOff, deliveryOff, bothHidden]);
  // related rail — also personalized (same brand via the buyer-scoped API; the
  // ISR fallback only renders if the fetch fails)
  const [rail, setRail] = useState<DProduct[]>(related);
  useEffect(() => {
    if (!p.brand?.slug) return;
    fetch(`/api/products?brand=${encodeURIComponent(p.brand.slug)}&limit=12`, { headers: customerAuthHeaders(), cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (Array.isArray(d?.products) && d.products.length) setRail(d.products); })
      .catch(() => {});
  }, [p.brand?.slug]);

  const gallery: string[] = (() => {
    try {
      const g = JSON.parse((p as { gallery?: string }).gallery || "[]");
      return Array.isArray(g) && g.length ? g : [p.image];
    } catch {
      return [p.image];
    }
  })();

  const unitItem = toCartItem(pp, "SINGLE");
  const up = unitPriceFor(unitItem, mode); // follows the selected pricing card
  const pickupRate = unitPriceFor(unitItem, "PICKUP");
  // DELIVERY rate = the product's FIXED admin delivery-rate column (same for every
  // buyer, never changes with tier) — the rate delivery orders actually bill.
  // Personalized: the admin's customer-wide rule / pin for THIS buyer rides in pp.
  const deliveryRate = deliveryUnitPrice(pp, currentTier(), "SINGLE");
  const lineTotal = Math.round(up * qty * 100) / 100;
  const key = lineKey(p.id, "SINGLE");
  const inCart = hydrated ? items.find((i) => lineKey(i.id, i.unitType) === key)?.qty ?? 0 : 0;
  const disc = discountPct(p.mrp, p.dealerPrice);

  const specRows: [string, string][] = [
    ["Brand", p.brand?.name ?? "—"],
    ["Category", [p.top?.name, p.mid?.name, p.end?.name].filter(Boolean).join(" › ")],
    ["Unit", p.unit ?? "Pcs"],
    ["Barcode", p.barcode || "—"],
  ];

  const addNow = (redirectCart = false) => {
    addItem({ ...unitItem, qty }, qty);
    if (redirectCart) openCart();
    else toast.success(`Added ${qty} × piece — ${p.name}`);
  };

  return (
    <div className="mx-auto max-w-[1400px] px-3 py-5 md:px-6">
      {/* breadcrumbs */}
      <nav aria-label="Breadcrumb" className="mb-4 flex flex-wrap items-center gap-1 text-[11px] text-gray-500">
        <Link href="/" className="hover:text-yellow-600">Home</Link>
        <span>/</span>
        <Link href="/catalog" className="hover:text-yellow-600">Catalog</Link>
        {p.top && (<><span>/</span><Link href={`/catalog?top=${p.top.id}`} className="hover:text-yellow-600">{p.top.name}</Link></>)}
        <span>/</span>
        <span className="font-semibold text-gray-800">{p.name}</span>
      </nav>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* gallery */}
        <div>
          <div className="relative aspect-square overflow-hidden rounded-2xl border bg-white">
            <Image src={gallery[imgIdx] || "/dmk-logo.png"} alt={p.name} fill priority sizes="(max-width:1024px) 100vw, 600px" className="object-cover" unoptimized />
            {/* in-stock glow — top-right corner of the main image */}
            <StockDot show={!!(p.inStock ?? (p.stock ?? 0) > 0)} className="right-3 top-3 h-4 w-4" />
            <div className="absolute left-3 top-3 flex flex-col gap-1">
              {disc > 0 && <span className="rounded-full bg-yellow-400 px-2.5 py-1 text-[11px] font-black text-black">{disc}% OFF</span>}
              {p.isDeal && <span className="flex items-center gap-1 rounded-full bg-red-500 px-2.5 py-1 text-[11px] font-bold text-white"><Zap className="h-3 w-3" /> Deal of the Day</span>}
              {p.isHot && <span className="flex items-center gap-1 rounded-full bg-orange-500 px-2.5 py-1 text-[11px] font-bold text-white"><Flame className="h-3 w-3" /> Hot</span>}
              {p.isTop && <span className="flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white"><TrendingUp className="h-3 w-3" /> Ready to Dispatch</span>}
            </div>
          </div>
          {gallery.length > 1 && (
            <div className="mt-2 flex gap-2 overflow-x-auto">
              {gallery.map((g, i) => (
                <button key={i} onClick={() => setImgIdx(i)} className={`relative h-16 w-16 shrink-0 overflow-hidden rounded-lg border-2 ${i === imgIdx ? "border-yellow-400" : "border-gray-200"}`}>
                  <Image src={g} alt={`${p.name} view ${i + 1}`} fill sizes="64px" className="object-cover" unoptimized />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* buy panel */}
        <div>
          <Link href={p.brand?.slug ? `/brand/${p.brand.slug}` : "/brands"} className="text-xs font-bold uppercase tracking-wide text-yellow-600 hover:underline">
            {p.brand?.name}
          </Link>
          <h1 className="mt-1 text-2xl font-black leading-tight text-gray-900 md:text-3xl">{p.name}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-gray-500">
            {!!p.rating && (
              <span className="flex items-center gap-1 rounded-lg bg-emerald-50 px-2 py-1 font-bold text-emerald-700">
                <Star className="h-3.5 w-3.5 fill-emerald-600 text-emerald-600" /> {p.rating.toFixed(1)} ({p.reviewCount ?? 0})
              </span>
            )}
            <span className="font-semibold text-emerald-600">Available to order</span>
          </div>

          {/* the two rates — TAP A CARD TO CHOOSE IT: the buy box below, the cart line and
              checkout all follow the selected card. Both cards share the same neutral style;
              only the selected one gets the yellow outline. Stacks vertically on phones,
              side-by-side from sm up; price rows are nowrap + tabular-nums so numbers never
              wrap mid-digit and both /pc markers sit on the same baseline.
              HIDDEN RATE MODES: a rate the admin switched off for this buyer never renders —
              and if BOTH rates are hidden the buyer sees "Prices on request" (no ordering). */}
          {bothHidden ? (
            <div className="mt-4 rounded-2xl border bg-white p-4 text-center">
              <p className="text-lg font-black text-gray-900">Prices on request</p>
              <p className="mt-1 text-[11px] leading-snug text-gray-500">Pickup and delivery pricing are not shown on your account — contact us and we will share the price and take your order.</p>
            </div>
          ) : (
            <>
              <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {!pickupOff && (
                  <button
                    type="button"
                    onClick={() => pickMode("PICKUP")}
                    aria-pressed={mode === "PICKUP"}
                    className={`rounded-2xl border-2 p-3 text-left transition ${mode === "PICKUP" ? "border-yellow-400 bg-yellow-50/70" : "border-gray-200 bg-white hover:border-gray-300"}`}
                  >
                    <p className={`flex items-center gap-1 whitespace-nowrap text-[10px] font-black uppercase tracking-wide ${mode === "PICKUP" ? "text-yellow-700" : "text-gray-500"}`}><Store className="h-3.5 w-3.5 shrink-0" /> Pickup pricing</p>
                    <p className="mt-0.5 flex items-baseline gap-1 whitespace-nowrap tabular-nums text-xl font-black text-gray-900">{formatINR(pickupRate)} <span className="text-[11px] font-semibold text-gray-500">/pc</span></p>
                    <p className="mt-0.5 truncate text-[10px] leading-snug text-gray-500">Pack rate — collect from {chosenWh ? chosenWh.name : "your nearest warehouse"}</p>
                  </button>
                )}
                {!deliveryOff && (
                  <button
                    type="button"
                    onClick={() => pickMode("DELIVERY")}
                    aria-pressed={mode === "DELIVERY"}
                    className={`rounded-2xl border-2 p-3 text-left transition ${mode === "DELIVERY" ? "border-yellow-400 bg-yellow-50/70" : "border-gray-200 bg-white hover:border-gray-300"}`}
                  >
                    <p className={`flex items-center gap-1 whitespace-nowrap text-[10px] font-black uppercase tracking-wide ${mode === "DELIVERY" ? "text-yellow-700" : "text-gray-500"}`}><Truck className="h-3.5 w-3.5 shrink-0" /> Delivery pricing</p>
                    <p className="mt-0.5 flex items-baseline gap-1 whitespace-nowrap tabular-nums text-xl font-black text-gray-900">{formatINR(deliveryRate)} <span className="text-[11px] font-semibold text-gray-500">/pc</span></p>
                    <p className="mt-0.5 text-[10px] leading-snug text-gray-500">Single piece price — delivered to your address · flat ₹250</p>
                  </button>
                )}
              </div>
              {pickupOff !== deliveryOff && (
                <p className="mt-1.5 text-center text-[10px] font-semibold text-gray-400">
                  {deliveryOff ? "Delivery pricing is not available on your account — pickup rates apply" : "Pickup pricing is not available on your account — delivery rates apply"}
                </p>
              )}
            </>
          )}

          {/* pickup-warehouse selector — which godown the buyer collects from */}
          {whs.length > 0 && (
            <div className="mt-2 flex items-center gap-2 rounded-xl border bg-white px-3 py-2">
              <Warehouse className="h-4 w-4 shrink-0 text-yellow-600" />
              <label className="shrink-0 text-[11px] font-semibold text-gray-600" htmlFor="pd-wh">Pickup from</label>
              <select
                id="pd-wh"
                value={whId}
                onChange={(e) => changeWh(e.target.value)}
                className="h-8 min-w-0 flex-1 rounded-lg border border-gray-200 px-2 text-[12px] outline-none focus:border-yellow-400"
              >
                {!whId && <option value="">Nearest / default warehouse</option>}
                {whs.map((w) => <option key={w.id} value={w.id}>{w.name}{w.city ? ` · ${w.city}` : ""}</option>)}
              </select>
            </div>
          )}

          {/* price block — single price per viewer, no tier/slab wording (owner rule:
              customers must never see tier labels or a tier price table) */}
          <div className="mt-4 flex flex-wrap items-end gap-3 rounded-2xl border bg-white p-4">
            {bothHidden ? (
              <div>
                <p className="text-2xl font-black text-gray-900">Prices on request</p>
                <p className="text-[11px] text-gray-500">Contact us — we will share the price for this product</p>
              </div>
            ) : (
              <div>
                <p className="text-3xl font-black text-gray-900">{formatINR(up)}</p>
                <p className="text-[11px] text-gray-500">per piece · {mode === "PICKUP" ? "pickup rate" : "delivery rate"}</p>
              </div>
            )}
            {!bothHidden && p.mrp > up && (
              <div className="text-right">
                <p className="text-base font-semibold text-gray-400 line-through">{formatINR(p.mrp)}</p>
                <p className="text-[11px] font-bold text-emerald-600">Save {formatINR(p.mrp - up)}</p>
              </div>
            )}
            <div className="ml-auto flex items-center gap-2">
              <div className="flex items-center rounded-lg border">
                <button onClick={() => setQty((q2) => Math.max(1, q2 - 1))} aria-label="Decrease qty" className="flex h-9 w-9 items-center justify-center hover:bg-gray-50"><Minus className="h-4 w-4" /></button>
                {/* bulk ordering — type the exact quantity instead of tapping + */}
                <QtyInput value={qty} onCommit={(n) => setQty(Math.max(1, n))} className="w-11 bg-transparent text-center text-sm font-black outline-none" />
                <button onClick={() => setQty((q2) => q2 + 1)} aria-label="Increase qty" className="flex h-9 w-9 items-center justify-center hover:bg-gray-50"><Plus className="h-4 w-4" /></button>
              </div>
              <button
                onClick={() => addNow(false)}
                disabled={bothHidden}
                title={bothHidden ? "Pricing on request — contact us to order" : undefined}
                className={`rounded-lg px-4 py-2.5 text-xs font-bold uppercase ${bothHidden ? "cursor-not-allowed bg-gray-300 text-gray-600" : "bg-black text-yellow-400 hover:bg-gray-800"}`}
              >
                <ShoppingCart className="mr-1 inline h-4 w-4" /> Add
              </button>
              <button
                onClick={() => addNow(true)}
                disabled={bothHidden}
                title={bothHidden ? "Pricing on request — contact us to order" : undefined}
                className={`rounded-lg px-4 py-2.5 text-xs font-black uppercase ${bothHidden ? "cursor-not-allowed bg-gray-200 text-gray-500" : "bg-yellow-400 text-black hover:bg-yellow-300"}`}
              >
                Buy Now
              </button>
            </div>
            {inCart > 0 && <p className="w-full text-[11px] font-semibold text-emerald-600">{inCart} × pieces in cart · {formatINR(lineTotal)}</p>}
          </div>

          {/* trust */}
          <div className="mt-3 grid grid-cols-3 gap-2 text-[11px]">
            <span className="flex items-center gap-1.5 rounded-lg border bg-white p-2.5 text-gray-600"><Truck className="h-4 w-4 text-yellow-500" /> 48h dispatch</span>
            <span className="flex items-center gap-1.5 rounded-lg border bg-white p-2.5 text-gray-600"><BadgeCheck className="h-4 w-4 text-yellow-500" /> Itemised estimate</span>
            <span className="flex items-center gap-1.5 rounded-lg border bg-white p-2.5 text-gray-600"><Package className="h-4 w-4 text-yellow-500" /> OTP delivery</span>
          </div>

          {/* specifications — right column, directly below the buy box */}
          <div className="mt-3 overflow-hidden rounded-2xl border bg-white">
            <p className="border-b bg-gray-50 px-4 py-2.5 text-xs font-bold uppercase tracking-wide text-gray-600">Specifications</p>
            <table className="w-full text-xs">
              <tbody>
                {specRows.map(([k, v], i) => (
                  <tr key={k} className={i % 2 ? "bg-gray-50/60" : ""}>
                    <td className="px-4 py-2 font-semibold text-gray-500">{k}</td>
                    <td className="px-4 py-2 text-right font-semibold text-gray-900">{v}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* related — SAME BRAND ONLY */}
      <section className="mt-10">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-black text-gray-900">More from {p.brand?.name}</h2>
            <p className="text-xs text-gray-500">Related products from the same brand only</p>
          </div>
          {p.brand?.slug && (
            <Link href={`/brand/${p.brand.slug}`} className="rounded-lg border px-3 py-2 text-xs font-bold text-gray-700 hover:border-yellow-400">
              Visit {p.brand.name} Store →
            </Link>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {rail.map((r) => <ProductCard key={r.id} p={r} />)}
        </div>
        {rail.length === 0 && (
          <div className="rounded-xl border border-dashed py-10 text-center text-sm text-gray-400">
            More products from this brand are being added.
          </div>
        )}
      </section>
    </div>
  );
}
