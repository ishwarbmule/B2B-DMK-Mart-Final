"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Heart, Package, Flame, TrendingUp, Star, Zap, Minus, Plus, ShoppingCart, Store, Truck } from "lucide-react";
import { toast } from "sonner";
import { useCartStore, formatINR, type CartItem, type UnitType, unitPriceFor, piecesPerUnit, lineKey } from "@/lib/store";
import { discountPct, type DProduct } from "@/lib/types";
import { useHydrated } from "@/hooks/use-hydrated";
import { useCustomerSession, currentTier } from "@/lib/customer-client";
import { deliveryUnitPrice, piecePriceOf } from "@/lib/pricing";

export function toCartItem(p: DProduct, unitType: UnitType = "SINGLE"): CartItem {
  // Cart lines carry the buyer's OWN tier price (pickup) + the product's FIXED
  // delivery rate — the server re-prices authoritatively at order time with the
  // same two owner rules (lib/pricing.ts).
  const tier = currentTier();
  const piece = piecePriceOf(p, tier);
  return {
    id: p.id, sku: p.sku, name: p.name, brand: p.brand?.name ?? "", image: p.image,
    slug: p.slug ?? "", packQty: p.packQty ?? 1, piecesPerBox: p.piecesPerBox ?? 0,
    price: p.dealPrice && p.dealPrice > 0 && p.isDeal ? p.dealPrice : piece,
    deliveryRate: deliveryUnitPrice(p, tier, "SINGLE"),
    packPrice: p.packPrice ?? 0,
    mrp: p.locPrice?.mrp ?? p.mrp, gst: p.gst, unitType, qty: 1,
  };
}

const UNIT_LABEL: Record<UnitType, string> = { SINGLE: "Pc", PACK: "Pack", BULK: "Case" };

/** "In stock" glow — an animated green dot pinned to the product image's top-right
 *  corner (the owner's stock signal). Out-of-stock products render nothing. */
export function StockDot({ show, className = "right-1 top-1" }: { show: boolean; className?: string }) {
  if (!show) return null;
  return (
    <span
      className={`pointer-events-none absolute z-[5] flex h-3.5 w-3.5 ${className}`}
      title="In stock — ready to dispatch"
      aria-label="In stock"
    >
      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-70 [animation-duration:1.6s]" />
      <span className="relative inline-flex h-3.5 w-3.5 rounded-full border-2 border-white bg-emerald-500 shadow-[0_0_7px_rgba(16,185,129,0.9)]" />
    </span>
  );
}

/** BULK ORDERING — type the exact quantity instead of tapping "+" 72 times.
 *  Direct-edit number box: digits only, commits on every keystroke, normalises to ≥1 on blur. */
export function QtyInput({
  value,
  onCommit,
  className,
  ariaLabel = "Quantity — type the exact number you need",
}: {
  value: number;
  onCommit: (n: number) => void;
  className?: string;
  ariaLabel?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(value));
  // keep the box in sync with external +/- buttons, but never fight the user's typing
  useEffect(() => {
    if (!editing) setDraft(String(value));
  }, [value, editing]);
  return (
    <input
      type="text"
      inputMode="numeric"
      value={draft}
      onFocus={() => {
        setEditing(true);
        setDraft(String(value));
      }}
      onChange={(e) => {
        const digits = e.target.value.replace(/[^0-9]/g, "").slice(0, 6);
        setDraft(digits);
        const n = parseInt(digits, 10);
        if (Number.isFinite(n) && n >= 1) onCommit(n);
      }}
      onBlur={() => {
        setEditing(false);
        const n = parseInt(draft, 10);
        if (!Number.isFinite(n) || n < 1) {
          setDraft("1");
          onCommit(1);
        } else {
          setDraft(String(n));
        }
      }}
      aria-label={ariaLabel}
      title="Type the exact quantity — no need to press + repeatedly"
      className={className ?? "w-9 bg-transparent text-center text-xs font-black outline-none"}
    />
  );
}

export function ProductCard({ p }: { p: DProduct }) {
  const hydrated = useHydrated();
  const addItem = useCartStore((s) => s.addItem);
  const items = useCartStore((s) => s.items);
  const setQty = useCartStore((s) => s.setQty);
  const sessionTier = useCustomerSession((s) => s.customer?.tier);
  const [wish, setWish] = useState(false);
  const unitType: UnitType = "SINGLE";
  const key = lineKey(p.id, unitType);
  const inCart = hydrated ? items.find((i) => lineKey(i.id, i.unitType) === key)?.qty ?? 0 : 0;
  // OWNER RULES — the BIG headline price is the product's FIXED DELIVERY rate (the
  // admin delivery-rate column, same for every buyer). The two rows below stay as
  // the owner set them: Pickup = the buyer's OWN tier price (tier1 account → tier1
  // price, tier2 → tier2 …; whole rupees, nothing else applied) · Delivery = the
  // same FIXED admin delivery-rate column (never changes with tier).
  // CUSTOMER-WIDE PRICE AUTHORITY — the admin can switch a rate OFF for this buyer
  // ("no pickup pricing showing" / "no delivery pricing showing"): the hidden rate
  // never renders here — cards show only the rate this buyer can actually see.
  const tier = sessionTier || "tier2";
  const piece = piecePriceOf(p, tier);
  const dealActive = p.isDeal && !!p.dealPrice && p.dealPrice > 0;
  const priceShown = dealActive ? (p.dealPrice ?? piece) : piece;
  const delRate = deliveryUnitPrice(p, tier, "SINGLE");
  const pickupOff = !!p.pickupHidden;
  const deliveryOff = !!p.deliveryHidden;
  const bothHidden = pickupOff && deliveryOff;
  // headline = delivery rate (owner rule) — but a delivery-hidden buyer sees their
  // pickup price up top instead; a buyer with BOTH rates hidden sees no number at all
  const headline = bothHidden ? 0 : deliveryOff ? priceShown : delRate;
  const disc = bothHidden ? 0 : discountPct(p.locPrice?.mrp ?? p.mrp, headline);
  const href = p.slug ? `/product/${p.slug}` : "#";

  return (
    <div className="group relative flex h-full flex-col overflow-hidden rounded-xl border bg-white transition hover:shadow-lg hover:shadow-black/5">
      <div className="absolute left-0 top-2 z-10 flex flex-col gap-1">
        {disc > 0 && (
          <span className="rounded-r-full bg-yellow-400 px-2 py-0.5 text-[11px] font-bold text-black">{disc}% OFF</span>
        )}
        {p.isDeal && (
          <span className="flex items-center gap-0.5 rounded-r-full bg-red-500 px-2 py-0.5 text-[10px] font-bold text-white">
            <Zap className="h-3 w-3" /> Deal
          </span>
        )}
        {p.isHot && (
          <span className="flex items-center gap-0.5 rounded-r-full bg-orange-500 px-2 py-0.5 text-[10px] font-bold text-white">
            <Flame className="h-3 w-3" /> Hot
          </span>
        )}
        {p.isTop && (
          <span className="flex items-center gap-0.5 rounded-r-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white">
            <TrendingUp className="h-3 w-3" /> Top
          </span>
        )}
      </div>
      <button
        onClick={() => setWish((w) => !w)}
        aria-label="Add to wishlist"
        className="absolute right-2 top-9 z-10 rounded-full bg-white/90 p-1.5 shadow-sm transition hover:scale-110"
      >
        <Heart className={`h-4 w-4 ${wish ? "fill-red-500 text-red-500" : "text-gray-400"}`} />
      </button>

      <Link href={href} className="relative block aspect-square w-full overflow-hidden bg-gray-50">
        <Image
          src={p.image || "/dmk-logo.png"}
          alt={p.name}
          fill
          sizes="(max-width: 640px) 50vw, 240px"
          className="object-cover transition duration-300 group-hover:scale-105"
          unoptimized
        />
        {/* in-stock glow — top-right corner of the image; OOS items show no dot */}
        <StockDot show={!!(p.inStock ?? (p.stock ?? 0) > 0)} />
      </Link>

      <div className="flex flex-1 flex-col gap-1 p-3">
        <Link href={p.brand?.slug ? `/brand/${p.brand.slug}` : "/brands"} className="w-fit">
          <p className="truncate text-[11px] font-semibold uppercase tracking-wide text-yellow-600 hover:underline">
            {p.brand?.name}
          </p>
        </Link>
        <Link href={href} className="line-clamp-2 min-h-[36px] text-sm font-medium leading-tight text-gray-900 hover:text-yellow-700">
          {p.name}
        </Link>
        <div className="flex items-center gap-2 text-[11px] text-gray-500">
          <Package className="h-3 w-3" />
          <span>Pack of {p.packQty}</span>
          {!!p.rating && (
            <span className="flex items-center gap-0.5 text-emerald-700">
              <Star className="h-3 w-3 fill-emerald-600 text-emerald-600" /> {p.rating?.toFixed(1)}
            </span>
          )}
        </div>
        <div className="mt-auto pt-1">
          {/* headline price — the FIXED delivery rate (owner rule), or this buyer's
              pickup price when the admin hid delivery pricing for them */}
          {!bothHidden ? (
            <div className="flex items-baseline gap-1.5">
              <span className="text-lg font-extrabold tracking-tight text-gray-900 sm:text-xl">{formatINR(headline)}</span>
              <span className="text-[11px] font-semibold text-gray-400">/pc</span>
              {(p.locPrice?.mrp ?? p.mrp) > headline && <span className="text-xs font-medium text-gray-400 line-through">{formatINR(p.locPrice?.mrp ?? p.mrp)}</span>}
            </div>
          ) : (
            <p className="text-sm font-extrabold text-gray-900">Prices on request</p>
          )}
          {/* the rates — label-left / price-right rows (receipt style): aligned edges
              on every device, prices never wrap mid-number or truncate, /pc never floats.
              A rate the admin hid for this buyer simply does not render. */}
          {!bothHidden ? (
            <div className="mt-1.5 space-y-1 rounded-lg bg-gray-50 px-1.5 py-2 text-[11px]">
              {!pickupOff && (
                <div className="flex items-center justify-between gap-1.5">
                  <span className="flex shrink-0 items-center gap-0.5 text-[9px] font-bold uppercase tracking-wide text-gray-500" title="Your tier price — collect from your nearest warehouse">
                    <Store className="h-2.5 w-2.5 shrink-0 text-yellow-600" /> Pickup
                  </span>
                  <span className="truncate text-xs font-black tabular-nums text-gray-900 sm:text-sm">
                    {formatINR(priceShown)}
                    <span className="ml-px text-[10px] font-semibold text-gray-400">/pc</span>
                  </span>
                </div>
              )}
              {!deliveryOff && (
                <div className={`flex items-center justify-between gap-1.5 ${pickupOff ? "" : "border-t border-gray-200 pt-1"}`}>
                  <span className="flex shrink-0 items-center gap-0.5 text-[9px] font-bold uppercase tracking-wide text-gray-500" title="Fixed delivery rate from the admin delivery-rate column — same for every customer, never changes with tier">
                    <Truck className="h-2.5 w-2.5 shrink-0 text-gray-500" /> Delivery
                  </span>
                  <span className="truncate text-xs font-black tabular-nums text-gray-900 sm:text-sm">
                    {formatINR(delRate)}
                    <span className="ml-px text-[10px] font-semibold text-gray-400">/pc</span>
                  </span>
                </div>
              )}
            </div>
          ) : (
            <p className="mt-1.5 rounded-lg bg-gray-50 px-2 py-2 text-[11px] font-semibold text-gray-500">Pricing on request — contact us to order</p>
          )}
          {hydrated && inCart > 0 ? (
            <div className="mt-2 flex items-center justify-between rounded-lg bg-yellow-400 px-1 py-1">
              <button
                onClick={() => setQty(key, inCart - 1)}
                aria-label="Decrease"
                className="flex h-6 w-6 items-center justify-center rounded-md hover:bg-black/10"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              {/* bulk ordering — the count itself is an editable box: type 72 directly */}
              <span className="flex items-center">
                <QtyInput value={inCart} onCommit={(n) => setQty(key, n)} className="w-9 bg-transparent text-center text-xs font-black outline-none" />
                <span className="pr-0.5 text-[10px] font-bold">pc</span>
              </span>
              <button
                onClick={() => setQty(key, inCart + 1)}
                aria-label="Increase"
                className="flex h-6 w-6 items-center justify-center rounded-md hover:bg-black/10"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <button
              onClick={() => {
                addItem(toCartItem(p, unitType), 1);
                toast.success(`Added ${p.name} (1 pc)`);
              }}
              disabled={bothHidden}
              title={bothHidden ? "Pricing on request — contact us to order" : undefined}
              className={`mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold uppercase tracking-wide transition ${
                bothHidden ? "cursor-not-allowed bg-gray-300 text-gray-600" : "bg-black text-yellow-400 hover:bg-gray-800"
              }`}
            >
              <ShoppingCart className="h-3.5 w-3.5" /> {bothHidden ? "Call to order" : "Add Piece"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** compact row card used in horizontal rails */
export function ProductCardMini({ p }: { p: DProduct }) {
  const addItem = useCartStore((s) => s.addItem);
  // headline price = the product's FIXED delivery rate (owner rule — same as ProductCard);
  // a delivery-hidden buyer sees their pickup price, a buyer with both rates hidden
  // sees no number at all (admin's customer-wide "no pricing showing" rule)
  const delRate = deliveryUnitPrice(p, currentTier(), "SINGLE");
  const pickupOff = !!p.pickupHidden;
  const deliveryOff = !!p.deliveryHidden;
  const bothHidden = pickupOff && deliveryOff;
  const dealActive = p.isDeal && !!p.dealPrice && p.dealPrice > 0;
  const headline = bothHidden ? 0 : deliveryOff ? (dealActive ? (p.dealPrice ?? piecePriceOf(p, currentTier())) : piecePriceOf(p, currentTier())) : delRate;
  const disc = bothHidden ? 0 : discountPct(p.locPrice?.mrp ?? p.mrp, headline);
  return (
    <div className="flex w-[240px] shrink-0 flex-col overflow-hidden rounded-xl border bg-white transition hover:shadow-md">
      <Link href={p.slug ? `/product/${p.slug}` : "#"} className="relative block aspect-square w-full overflow-hidden bg-gray-50">
        <Image src={p.image || "/dmk-logo.png"} alt={p.name} fill sizes="240px" className="object-cover" unoptimized />
        {/* in-stock glow — top-right corner; OOS items show no dot */}
        <StockDot show={!!(p.inStock ?? (p.stock ?? 0) > 0)} />
        {disc > 0 && (
          <span className="absolute left-2 top-2 rounded-full bg-red-500 px-2 py-0.5 text-[10px] font-bold text-white">
            {disc}% OFF
          </span>
        )}
      </Link>
      <div className="flex flex-1 flex-col gap-0.5 p-2.5">
        <p className="truncate text-[10px] font-semibold uppercase tracking-wide text-yellow-600">{p.brand?.name}</p>
        <Link href={p.slug ? `/product/${p.slug}` : "#"} className="line-clamp-2 text-xs font-medium leading-tight hover:text-yellow-700">
          {p.name}
        </Link>
        <div className="mt-auto flex items-center justify-between pt-1.5">
          <div>
            {!bothHidden ? (
              <>
                <span className="text-base font-extrabold text-gray-900">{formatINR(headline)}</span>
                {(p.locPrice?.mrp ?? p.mrp) > headline && <span className="ml-1 text-[11px] text-gray-400 line-through">{formatINR(p.locPrice?.mrp ?? p.mrp)}</span>}
              </>
            ) : (
              <span className="text-[11px] font-bold text-gray-700">Prices on request</span>
            )}
          </div>
          <button
            onClick={() => {
              addItem(toCartItem(p, "SINGLE"), 1);
              toast.success(`Added ${p.name}`);
            }}
            disabled={bothHidden}
            aria-label={`Add ${p.name}`}
            className={`rounded-md px-2 py-1 text-[10px] font-bold uppercase ${
              bothHidden ? "cursor-not-allowed bg-gray-300 text-gray-600" : "bg-black text-yellow-400"
            }`}
          >
            {bothHidden ? "Call" : "Add"}
          </button>
        </div>
      </div>
    </div>
  );
}

export { UNIT_LABEL, unitPriceFor, piecesPerUnit };
