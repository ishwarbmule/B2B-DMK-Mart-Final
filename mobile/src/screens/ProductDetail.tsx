/**
 * Product detail — a faithful native mirror of the WEBSITE product page
 * (src/components/dmk/product-detail.tsx), mobile view:
 *
 *   • gallery + badges + in-stock glow
 *   • THE TWO RATES — PICKUP and DELIVERY pricing cards, tap a card to choose
 *     it (the buy box and cart follow the selected card). NOTHING else sits in
 *     the rates container — per-piece prices only, exactly like the website.
 *   • HIDDEN RATE MODES — a rate the admin switched off for this buyer never
 *     renders; both hidden → "Prices on request" with ordering disabled.
 *   • buy box — ONE quantity stepper (pieces), and BOTH rates stay on screen
 *     while the buyer types the quantity (their strip sits inside the block).
 *   • trust row + specifications — same rows as the site
 *   • related products — "More from {brand}", same brand only, fetched through
 *     the same buyer-scoped API the website uses (brand authority respected).
 */
import React, { useEffect, useMemo, useState } from "react";
import { Alert, Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { ApiProduct } from "../lib/api";
import { deliveryUnitPrice, discountPct, formatINR, piecePriceOf, type Fulfillment } from "../lib/pricing";
import { useApp } from "../store/app";
import { endpoints } from "../lib/api";
import { profileGate } from "../lib/gate";
import { C, Chip, Spacing } from "../components/ui";
import { QtyInput } from "../components/QtyInput";
import { ProductCard } from "../components/ProductCard";
import { cdn } from "../lib/img";

type Nav = {
  route: { params: { product: ApiProduct } };
  navigation: { goBack: () => void; push: (s: string, p?: unknown) => void; navigate: (s: string, p?: unknown) => void };
};

export function ProductDetailScreen({ route, navigation }: Nav) {
  const initial = route.params.product;
  const { customer, warehouse, catalog, cart, addToCart } = useApp();
  const tier = customer?.tier || "tier2";

  // PERSONALIZED PRICE SYNC — the list payload ships raw catalog columns; this
  // buyer's real prices (tier swaps, the admin's customer-wide rule, per-product
  // pins) come from the same /api/products single fetch the website uses.
  const [live, setLive] = useState<Partial<ApiProduct> | null>(null);
  useEffect(() => {
    let on = true;
    endpoints
      .products({ id: initial.id })
      .then((d) => {
        const hit = d.products?.[0];
        if (on && hit) setLive(hit);
      })
      .catch(() => {});
    return () => {
      on = false;
    };
  }, [initial.id]);
  const p: ApiProduct = live ? { ...initial, ...live } : initial;

  // HIDDEN RATE MODES — "no pickup pricing showing" / "no delivery pricing
  // showing": the admin switched a rate off for this buyer (customer-wide rule
  // or the row flag the server personalises). The hidden card never renders; if
  // BOTH are hidden the page shows "Prices on request" with ordering disabled
  // (the orders API refuses those too).
  const pickupOff = !!p.pickupHidden || !!customer?.pickupHidden;
  const deliveryOff = !!p.deliveryHidden || !!customer?.deliveryHidden;
  const bothHidden = pickupOff && deliveryOff;

  // Fulfilment selection — the PICKUP / DELIVERY pricing cards ARE the selector:
  // tapping one reprices the buy box and the cart/checkout follow it.
  const [mode, setMode] = useState<Fulfillment>(deliveryOff && !pickupOff ? "PICKUP" : "DELIVERY");
  useEffect(() => {
    if (bothHidden) return;
    if (mode === "PICKUP" && pickupOff && !deliveryOff) setMode("DELIVERY");
    else if (mode === "DELIVERY" && deliveryOff && !pickupOff) setMode("PICKUP");
  }, [bothHidden, deliveryOff, mode, pickupOff]);

  // RELATED — same brand only (the buyer-scoped API filters by the admin's
  // brand authority, warehouse scope and live prices exactly like the website).
  const [rail, setRail] = useState<ApiProduct[]>([]);
  const [railLoaded, setRailLoaded] = useState(false);
  useEffect(() => {
    if (!initial.brand?.slug) {
      setRailLoaded(true);
      return;
    }
    let on = true;
    endpoints
      .products({ brand: initial.brand.slug, limit: 12 })
      .then((d) => {
        if (on) {
          setRail(d.products ?? []);
          setRailLoaded(true);
        }
      })
      .catch(() => {
        if (on) setRailLoaded(true);
      });
    return () => {
      on = false;
    };
  }, [initial.brand?.slug, initial.id]);

  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(false);
  useEffect(() => {
    if (!added) return;
    const t = setTimeout(() => setAdded(false), 1800);
    return () => clearTimeout(t);
  }, [added]);

  // ── the two rates — exact website math ──────────────────────────────────
  const mrp = p.locPrice?.mrp ?? p.mrp;
  const piece = piecePriceOf(p, tier);
  const dealActive = p.isDeal && (p.dealPrice ?? 0) > 0;
  // PICKUP rate = the buyer's own tier piece price (deal price wins while a deal
  // is live — same as the website's toCartItem → unitPriceFor(item, "PICKUP"))
  const pickupRate = dealActive ? (p.dealPrice ?? piece) : piece;
  // DELIVERY rate = the product's FIXED admin delivery-rate column (same for
  // every buyer, never changes with tier — the rate delivery orders bill)
  const deliveryRate = deliveryUnitPrice(p, tier, "SINGLE");
  const up = mode === "PICKUP" ? pickupRate : deliveryRate > 0 ? deliveryRate : pickupRate;
  const inCart = useMemo(
    () => cart.find((l) => l.product.id === p.id && l.unitType === "SINGLE")?.qty ?? 0,
    [cart, p.id],
  );
  const disc = discountPct(mrp, p.dealerPrice);

  // category names for the specifications table (from the cached catalog tree)
  const catRow = useMemo(() => {
    const top = (catalog?.tops ?? []).find((t) => t.id === p.topId);
    const mid = top?.mids?.find((m) => m.id === p.midId);
    return [top?.name, mid?.name].filter(Boolean).join(" › ");
  }, [catalog, p.topId, p.midId]);

  const addNow = (buyNow: boolean) => {
    if (bothHidden) return;
    // PROFILE GATE — buying (even "Add") is locked until the profile is complete
    if (!profileGate(customer, () => navigation.navigate("EditProfile"))) return;
    addToCart(p, "SINGLE", qty);
    if (buyNow) navigation.navigate("Main", { screen: "Cart", params: { fulfillment: mode } });
    else setAdded(true);
  };

  const img = cdn(p.image, 720);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: Spacing.l, paddingBottom: Spacing.xl * 2 }}>
      {/* gallery + badges — same badge stack as the website detail */}
      <View style={st.imgCard}>
        {img ? (
          <Image source={{ uri: img }} style={st.img} resizeMode="cover" progressiveRenderingEnabled resizeMethod="resize" />
        ) : (
          <Image source={require("../../assets/icon.png")} style={[st.img, st.imgLogo]} resizeMode="contain" />
        )}
        <View style={st.badgeCol} pointerEvents="none">
          {disc > 0 ? <Text style={[st.pill, { backgroundColor: C.yellow, color: C.ink }]}>{disc}% OFF</Text> : null}
          {p.isDeal ? <Text style={[st.pill, { backgroundColor: C.red, color: C.white }]}>Deal of the Day</Text> : null}
          {p.isHot ? <Text style={[st.pill, { backgroundColor: C.orange, color: C.white }]}>Hot</Text> : null}
          {p.isTop ? <Text style={[st.pill, { backgroundColor: C.green, color: C.white }]}>Ready to Dispatch</Text> : null}
        </View>
        {/* in-stock glow — top-right corner of the main image (site parity) */}
        {p.inStock ? <View style={st.glow}><View style={st.glowCore} /></View> : null}
      </View>

      <Text style={st.brand}>{p.company || p.brand?.name || ""}</Text>
      <Text style={st.name}>{p.name}</Text>
      <Text style={st.available}>{p.inStock ? "Available to order" : "Available to order — confirm stock with us"}</Text>

      {/* ── THE TWO RATES — tap a card to choose it ─────────────────────────
          Selected card gets the yellow outline; the buy box, cart line and
          checkout all follow the selected card. NOTHING else sits in this
          container — per-piece pickup and delivery pricing only. */}
      {bothHidden ? (
        <View style={st.onRequestCard}>
          <Text style={st.onRequestTitle}>Prices on request</Text>
          <Text style={st.onRequestBody}>
            Pickup and delivery pricing are not shown on your account — contact us and we will share the price and take your order.
          </Text>
        </View>
      ) : (
        <>
          <View style={st.rateRowWrap}>
            {!pickupOff ? (
              <Pressable
                onPress={() => setMode("PICKUP")}
                accessibilityLabel="Choose pickup pricing"
                style={[st.rateCard, mode === "PICKUP" && st.rateCardOn]}
              >
                <Text style={[st.rateLabel, mode === "PICKUP" && { color: C.amber }]} numberOfLines={1}>PICKUP PRICING</Text>
                <View style={st.ratePriceRow}>
                  <Text style={st.ratePrice} numberOfLines={1}>{formatINR(pickupRate)}</Text>
                  <Text style={st.ratePer}>/pc</Text>
                </View>
                <Text style={st.rateSub} numberOfLines={2}>
                  Pack rate — collect from {warehouse?.name ?? "your nearest warehouse"}
                </Text>
              </Pressable>
            ) : null}
            {!deliveryOff ? (
              <Pressable
                onPress={() => setMode("DELIVERY")}
                accessibilityLabel="Choose delivery pricing"
                style={[st.rateCard, !pickupOff && { flex: 1 }, mode === "DELIVERY" && st.rateCardOn]}
              >
                <Text style={[st.rateLabel, mode === "DELIVERY" && { color: C.amber }]} numberOfLines={1}>DELIVERY PRICING</Text>
                <View style={st.ratePriceRow}>
                  <Text style={st.ratePrice} numberOfLines={1}>{formatINR(deliveryRate)}</Text>
                  <Text style={st.ratePer}>/pc</Text>
                </View>
                <Text style={st.rateSub} numberOfLines={2}>
                  Single piece price — delivered to your address · flat ₹250
                </Text>
              </Pressable>
            ) : null}
          </View>
          {pickupOff !== deliveryOff ? (
            <Text style={st.rateNote}>
              {deliveryOff
                ? "Delivery pricing is not available on your account — pickup rates apply"
                : "Pickup pricing is not available on your account — delivery rates apply"}
            </Text>
          ) : null}
        </>
      )}

      {/* buy box — the big price follows the selected card; the qty stepper is
          the website's single manual box, and BOTH rates stay visible right
          inside this block while the buyer types the quantity */}
      <View style={st.buyBox}>
        {bothHidden ? (
          <View>
            <Text style={st.bigPrice}>Prices on request</Text>
            <Text style={st.bigSub}>Contact us — we will share the price for this product</Text>
          </View>
        ) : (
          <>
            <View style={{ flex: 1 }}>
              <Text style={st.bigPrice} numberOfLines={1}>{formatINR(up)}</Text>
              <Text style={st.bigSub}>per piece · {mode === "PICKUP" ? "pickup rate" : "delivery rate"}</Text>
            </View>
            {mrp > up ? (
              <View style={{ alignItems: "flex-end" }}>
                <Text style={st.mrp}>{formatINR(mrp)}</Text>
                <Text style={st.save}>Save {formatINR(mrp - up)}</Text>
              </View>
            ) : null}
          </>
        )}

        {/* both rates, always on screen while ordering (owner requirement) */}
        {!bothHidden ? (
          <View style={st.bothRates}>
            {!pickupOff ? (
              <View style={st.bothRateRow}>
                <Text style={st.bothRateLabel} numberOfLines={1}>Pickup</Text>
                <Text style={st.bothRateVal} numberOfLines={1}>{formatINR(pickupRate)}<Text style={st.bothRatePer}>/pc</Text></Text>
              </View>
            ) : null}
            {!deliveryOff ? (
              <View style={[st.bothRateRow, !pickupOff && st.bothRateDivided]}>
                <Text style={st.bothRateLabel} numberOfLines={1}>Delivery</Text>
                <Text style={st.bothRateVal} numberOfLines={1}>{formatINR(deliveryRate)}<Text style={st.bothRatePer}>/pc</Text></Text>
              </View>
            ) : null}
          </View>
        ) : null}

        <View style={st.buyRow}>
          <View style={st.stepper}>
            <Text style={st.stepBtn} onPress={() => setQty(Math.max(1, qty - 1))} accessibilityLabel="Decrease quantity">−</Text>
            <QtyInput value={qty} onCommit={(n) => setQty(Math.max(1, n))} width={40} fontSize={15} />
            <Text style={st.stepBtn} onPress={() => setQty(qty + 1)} accessibilityLabel="Increase quantity">+</Text>
          </View>
          <Pressable
            onPress={() => addNow(false)}
            disabled={bothHidden}
            style={[st.addBtn, bothHidden && st.btnOff]}
          >
            <Text style={[st.addBtnText, bothHidden && { color: "#6B7280" }]}>Add</Text>
          </Pressable>
          <Pressable
            onPress={() => addNow(true)}
            disabled={bothHidden}
            style={[st.buyBtn, bothHidden && st.btnOff]}
          >
            <Text style={[st.buyBtnText, bothHidden && { color: "#9CA3AF" }]}>Buy Now</Text>
          </Pressable>
        </View>
        {added ? <Text style={st.addedFlash}>Added {qty} × pc to cart ✓</Text> : null}
        {inCart > 0 ? (
          <Text style={st.inCart}>{inCart} × pieces in cart · {formatINR(up * inCart)}</Text>
        ) : null}
      </View>

      {/* trust row — same three cards as the website */}
      <View style={st.trustRow}>
        <View style={st.trustCard}><Text style={st.trustIcon}>🚚</Text><Text style={st.trustText}>48h dispatch</Text></View>
        <View style={st.trustCard}><Text style={st.trustIcon}>🧾</Text><Text style={st.trustText}>Itemised estimate</Text></View>
        <View style={st.trustCard}><Text style={st.trustIcon}>📦</Text><Text style={st.trustText}>OTP delivery</Text></View>
      </View>

      {/* specifications — same rows as the website table */}
      <View style={st.specCard}>
        <Text style={st.specHead}>SPECIFICATIONS</Text>
        {([
          ["Brand", p.company || p.brand?.name || "—"],
          ["Category", catRow || "—"],
          ["Unit", p.unit || "Pcs"],
          ["Barcode", p.barcode || "—"],
        ] as [string, string][]).map(([k, v], i) => (
          <View key={k} style={[st.specRow, i % 2 === 1 && st.specRowAlt]}>
            <Text style={st.specKey}>{k}</Text>
            <Text style={st.specVal} numberOfLines={1}>{v}</Text>
          </View>
        ))}
      </View>

      <Text style={st.sku}>SKU {p.sku}</Text>

      {/* ── RELATED — same brand only (website parity section) ───────────── */}
      <View style={st.relatedHead}>
        <View style={{ flex: 1 }}>
          <Text style={st.relatedTitle}>More from {p.company || p.brand?.name || "this brand"}</Text>
          <Text style={st.relatedSub}>Related products from the same brand only</Text>
        </View>
        <Chip text="Same brand" tone="yellow" />
      </View>
      {rail.length > 0 ? (
        <View>
          {chunk2(rail.filter((r) => r.id !== p.id)).map((pair, i) => (
            <View key={i} style={st.relatedRow}>
              {pair.map((r) => (
                <ProductCard
                  key={r.id}
                  p={r}
                  onOpen={() => navigation.push("ProductDetail", { product: r })}
                />
              ))}
            </View>
          ))}
        </View>
      ) : railLoaded ? (
        <View style={st.relatedEmpty}>
          <Text style={st.relatedEmptyText}>More products from this brand are being added.</Text>
        </View>
      ) : (
        <Text style={st.relatedLoading}>Loading related products…</Text>
      )}
    </ScrollView>
  );
}

/** split a list into pairs for the 2-column related grid */
function chunk2<T>(arr: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += 2) out.push(arr.slice(i, i + 2));
  return out;
}

const st = StyleSheet.create({
  imgCard: { borderRadius: 16, overflow: "hidden", backgroundColor: "#F3F4F6" },
  img: { width: "100%", aspectRatio: 1 },
  imgLogo: { backgroundColor: C.white, opacity: 0.4 },
  badgeCol: { position: "absolute", left: 10, top: 10, gap: 5 },
  pill: {
    alignSelf: "flex-start",
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
    fontSize: 10.5,
    fontWeight: "800",
    overflow: "hidden",
  },
  glow: { position: "absolute", right: 10, top: 10, width: 16, height: 16, borderRadius: 8, backgroundColor: "rgba(16,185,129,0.35)", alignItems: "center", justifyContent: "center" },
  glowCore: { width: 11, height: 11, borderRadius: 6, backgroundColor: C.green, borderWidth: 2, borderColor: C.white },
  brand: { color: C.amber, fontWeight: "900", fontSize: 12, textTransform: "uppercase", letterSpacing: 0.5, marginTop: Spacing.l },
  name: { fontSize: 20, fontWeight: "900", color: C.ink, marginTop: 3, lineHeight: 26 },
  available: { fontSize: 12, fontWeight: "700", color: C.green, marginTop: 5 },

  // the two rate cards
  rateRowWrap: { flexDirection: "row", gap: Spacing.s, marginTop: Spacing.l },
  rateCard: {
    flex: 1,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: C.lightGray,
    backgroundColor: C.white,
    padding: Spacing.m,
  },
  rateCardOn: { borderColor: C.yellow, backgroundColor: "#FEFCE8" },
  rateLabel: { fontSize: 10, fontWeight: "900", color: C.gray, textTransform: "uppercase", letterSpacing: 0.6 },
  ratePriceRow: { flexDirection: "row", alignItems: "baseline", gap: 3, marginTop: 3 },
  ratePrice: { fontSize: 20, fontWeight: "900", color: C.ink, fontVariant: ["tabular-nums"] },
  ratePer: { fontSize: 11, fontWeight: "700", color: C.gray },
  rateSub: { fontSize: 10, color: C.gray, marginTop: 3, lineHeight: 13 },
  rateNote: { fontSize: 10, fontWeight: "700", color: "#9CA3AF", textAlign: "center", marginTop: 6 },
  onRequestCard: { borderWidth: 1, borderColor: C.lightGray, backgroundColor: C.white, borderRadius: 16, padding: Spacing.l, marginTop: Spacing.l, alignItems: "center" },
  onRequestTitle: { fontSize: 17, fontWeight: "900", color: C.ink },
  onRequestBody: { fontSize: 11, color: C.gray, marginTop: 4, lineHeight: 15, textAlign: "center" },

  // buy box
  buyBox: { backgroundColor: C.white, borderRadius: 16, borderWidth: 1, borderColor: C.lightGray, padding: Spacing.l, marginTop: Spacing.l },
  bigPrice: { fontSize: 30, fontWeight: "900", color: C.ink },
  bigSub: { fontSize: 11, color: C.gray, marginTop: 2 },
  mrp: { fontSize: 15, fontWeight: "700", color: "#9CA3AF", textDecorationLine: "line-through" },
  save: { fontSize: 11.5, fontWeight: "800", color: C.green, marginTop: 2 },
  bothRates: { backgroundColor: "#F9FAFB", borderRadius: 10, paddingHorizontal: Spacing.m, paddingVertical: 7, marginTop: Spacing.m },
  bothRateRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 4 },
  bothRateDivided: { borderTopWidth: 1, borderTopColor: "#E5E7EB" },
  bothRateLabel: { fontSize: 10, fontWeight: "800", color: C.gray, textTransform: "uppercase", letterSpacing: 0.5 },
  bothRateVal: { fontSize: 13.5, fontWeight: "900", color: C.ink, fontVariant: ["tabular-nums"] },
  bothRatePer: { fontSize: 10, fontWeight: "600", color: "#9CA3AF" },
  buyRow: { flexDirection: "row", alignItems: "center", gap: Spacing.s, marginTop: Spacing.l },
  stepper: { flexDirection: "row", alignItems: "center", borderWidth: 1, borderColor: C.lightGray, borderRadius: 10, backgroundColor: C.white, overflow: "hidden" },
  stepBtn: { fontSize: 20, fontWeight: "900", color: C.ink, paddingHorizontal: 11, paddingVertical: 5 },
  addBtn: { backgroundColor: C.ink, borderRadius: 10, paddingHorizontal: 16, paddingVertical: 12 },
  addBtnText: { color: C.yellow, fontSize: 12.5, fontWeight: "800", textTransform: "uppercase" },
  buyBtn: { backgroundColor: C.yellow, borderRadius: 10, paddingHorizontal: 16, paddingVertical: 12, flex: 1, alignItems: "center" },
  buyBtnText: { color: C.ink, fontSize: 12.5, fontWeight: "900", textTransform: "uppercase" },
  btnOff: { backgroundColor: "#E5E7EB" },
  addedFlash: { fontSize: 12, fontWeight: "800", color: C.green, marginTop: Spacing.s },
  inCart: { fontSize: 11.5, fontWeight: "700", color: C.green, marginTop: Spacing.s },

  // trust + specs
  trustRow: { flexDirection: "row", gap: Spacing.s, marginTop: Spacing.l },
  trustCard: { flex: 1, borderWidth: 1, borderColor: C.lightGray, backgroundColor: C.white, borderRadius: 12, padding: Spacing.m, alignItems: "center", gap: 4 },
  trustIcon: { fontSize: 16 },
  trustText: { fontSize: 10.5, fontWeight: "700", color: C.dark, textAlign: "center" },
  specCard: { borderRadius: 16, borderWidth: 1, borderColor: C.lightGray, backgroundColor: C.white, marginTop: Spacing.l, overflow: "hidden" },
  specHead: { fontSize: 11, fontWeight: "900", color: C.gray, textTransform: "uppercase", letterSpacing: 0.8, paddingHorizontal: Spacing.l, paddingVertical: 10, backgroundColor: "#F3F4F6", borderBottomWidth: 1, borderBottomColor: "#F3F4F6" },
  specRow: { flexDirection: "row", justifyContent: "space-between", paddingHorizontal: Spacing.l, paddingVertical: 9 },
  specRowAlt: { backgroundColor: "#FAFAFA" },
  specKey: { fontSize: 12.5, fontWeight: "700", color: C.gray },
  specVal: { fontSize: 12.5, fontWeight: "700", color: C.ink, flex: 1, textAlign: "right", marginLeft: Spacing.l },
  sku: { fontSize: 11, color: "#9CA3AF", marginTop: Spacing.m },

  // related products
  relatedHead: { flexDirection: "row", alignItems: "center", gap: Spacing.s, marginTop: Spacing.xl + 8, marginBottom: Spacing.s },
  relatedTitle: { fontSize: 17, fontWeight: "900", color: C.ink },
  relatedSub: { fontSize: 11, color: C.gray, marginTop: 2 },
  relatedRow: { flexDirection: "row" },
  relatedEmpty: { borderWidth: 1, borderStyle: "dashed", borderColor: C.lightGray, borderRadius: 12, paddingVertical: 28, alignItems: "center" },
  relatedEmptyText: { fontSize: 12.5, color: "#9CA3AF" },
  relatedLoading: { fontSize: 12.5, color: C.gray, textAlign: "center", paddingVertical: Spacing.l },
});
