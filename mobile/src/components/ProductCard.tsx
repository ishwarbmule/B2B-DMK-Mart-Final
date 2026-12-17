/**
 * Catalog product card — a faithful native mirror of the WEBSITE card
 * (src/components/dmk/product-card.tsx), same structure top to bottom:
 *
 *   • badges stack        — % OFF (yellow) · Deal (red) · Hot (orange) · Top (green)
 *   • in-stock glow dot   — pinned to the image's top-right corner
 *   • brand line          — uppercase amber, one line
 *   • name                — two lines, no truncation mid-word
 *   • pack row            — "Pack of N" (+ rating when the product has one)
 *   • headline price      — the FIXED delivery rate /pc + struck-through MRP
 *   • rates box           — receipt-style rows: Pickup (buyer's own tier piece
 *                           price) and Delivery (fixed admin rate), label left /
 *                           price right — they can never wrap or misalign
 *   • action              — ONE "Add Piece" button exactly like the site; once
 *                           the piece is in the cart the button becomes the
 *                           yellow stepper with the manual quantity box (type 72
 *                           directly). No Pack button on the card — that is the
 *                           website's behaviour and the owner's rule.
 *   • rate visibility     — rates the admin hid for this buyer never render;
 *                           both hidden → "Pricing on request" and no numbers.
 */
import React, { useMemo } from "react";
import { Alert, Image, Pressable, StyleSheet, Text, View } from "react-native";
import type { ApiProduct } from "../lib/api";
import { deliveryUnitPrice, discountPct, formatINR, piecePriceOf } from "../lib/pricing";
import { C } from "./ui";
import { useApp } from "../store/app";
import { QtyInput } from "./QtyInput";
import { cdn } from "../lib/img";

export function ProductCard({ p, onOpen }: { p: ApiProduct; onOpen: () => void }) {
  const { customer, cart, addToCart, setLineQty } = useApp();
  const tier = customer?.tier || "tier2";

  // ── prices — the exact website rules (lib/pricing.ts on both sides) ──
  const mrp = p.locPrice?.mrp ?? p.mrp;
  const piece = piecePriceOf(p, tier);
  const dealActive = p.isDeal && (p.dealPrice ?? 0) > 0;
  const priceShown = dealActive ? (p.dealPrice ?? piece) : piece;
  const delRate = deliveryUnitPrice(p, tier, "SINGLE");
  // HIDDEN RATE MODES — the admin switched a rate off for THIS buyer (customer-wide
  // rule rides in the session like the website's sessionCustomer, and the same flag
  // rides on every product row the server personalises). Either source hides it.
  const pickupOff = !!p.pickupHidden || !!customer?.pickupHidden;
  const deliveryOff = !!p.deliveryHidden || !!customer?.deliveryHidden;
  const bothHidden = pickupOff && deliveryOff;
  // headline = the FIXED delivery rate (owner rule) — a delivery-hidden buyer
  // sees their pickup price up top; both hidden → no number at all
  const headline = bothHidden ? 0 : deliveryOff ? priceShown : delRate;
  const disc = bothHidden ? 0 : discountPct(mrp, headline);
  const packPieces = Math.max(1, p.packQty || 1);

  // piece line in the cart (the card adds pieces, same as the site) → stepper
  const inCart = useMemo(
    () => cart.find((l) => l.product.id === p.id && l.unitType === "SINGLE")?.qty ?? 0,
    [cart, p.id],
  );

  const img = cdn(p.image, 480);

  return (
    <View style={st.card}>
      <Pressable onPress={onOpen} style={st.imgWrap}>
        {img ? (
          <Image source={{ uri: img }} style={st.img} resizeMode="cover" progressiveRenderingEnabled resizeMethod="resize" />
        ) : (
          <View style={[st.img, st.noImg]}>
            <Image source={require("../../assets/icon.png")} style={st.noImgLogo} resizeMode="contain" />
          </View>
        )}
        {/* badges — top-left stack, same order and colours as the web card */}
        <View style={st.badgeCol} pointerEvents="none">
          {disc > 0 ? <Text style={[st.pill, { backgroundColor: C.yellow, color: C.ink }]}>{disc}% OFF</Text> : null}
          {p.isDeal ? <Text style={[st.pill, { backgroundColor: C.red, color: C.white }]}>Deal</Text> : null}
          {p.isHot ? <Text style={[st.pill, { backgroundColor: C.orange, color: C.white }]}>Hot</Text> : null}
          {p.isTop ? <Text style={[st.pill, { backgroundColor: C.green, color: C.white }]}>Top</Text> : null}
        </View>
        {/* in-stock glow — green dot pinned to the image; OOS shows none */}
        {p.inStock ? <View style={st.glow}><View style={st.glowCore} /></View> : null}
      </Pressable>

      <Pressable onPress={onOpen} style={st.info}>
        <Text style={st.company} numberOfLines={1}>
          {p.company || p.brand?.name || ""}
        </Text>
        <Text style={st.name} numberOfLines={2}>
          {p.name}
        </Text>
        <View style={st.packRow}>
          <Text style={st.packLine}>Pack of {packPieces}{p.unit && p.unit !== "PCS" ? ` · ${p.unit}` : ""}</Text>
          {!!p.rating && p.rating > 0 ? (
            <Text style={st.rating}>★ {p.rating.toFixed(1)}</Text>
          ) : null}
        </View>

        {/* headline price + receipt-style rate rows — label left, price right,
            so numbers never wrap mid-value on any screen width */}
        {!bothHidden ? (
          <>
            <View style={st.priceRow}>
              <Text style={st.price}>{formatINR(headline)}</Text>
              <Text style={st.per}>/pc</Text>
              {mrp > headline ? <Text style={st.mrp}>{formatINR(mrp)}</Text> : null}
            </View>
            <View style={st.rateBox}>
              {!pickupOff ? (
                <View style={st.rateRow}>
                  <Text style={st.rateLabel}>Pickup</Text>
                  <Text style={st.rateVal} numberOfLines={1}>
                    {formatINR(priceShown)}
                    <Text style={st.ratePer}>/pc</Text>
                  </Text>
                </View>
              ) : null}
              {!deliveryOff ? (
                <View style={[st.rateRow, !pickupOff && st.rateRowDivided]}>
                  <Text style={st.rateLabel}>Delivery</Text>
                  <Text style={st.rateVal} numberOfLines={1}>
                    {formatINR(delRate)}
                    <Text style={st.ratePer}>/pc</Text>
                  </Text>
                </View>
              ) : null}
            </View>
          </>
        ) : (
          <View style={st.rateBox}>
            <Text style={st.onRequest}>Pricing on request — contact us to order</Text>
          </View>
        )}

        {/* ONE action, exactly like the website: "Add Piece" → yellow stepper
            with the manual quantity box once the piece is in the cart */}
        {bothHidden ? (
          <Pressable style={[st.addBtn, st.addBtnOff]} onPress={onOpen}>
            <Text style={st.addBtnOffText}>Call to order</Text>
          </Pressable>
        ) : inCart > 0 ? (
          <View style={st.stepper}>
            <Pressable style={st.stepBtn} onPress={() => setLineQty(p.id, "SINGLE", inCart - 1)} accessibilityLabel="Decrease">
              <Text style={st.stepTxt}>−</Text>
            </Pressable>
            <View style={st.stepInput}>
              <QtyInput value={inCart} onCommit={(n) => setLineQty(p.id, "SINGLE", n)} width={36} fontSize={12} />
              <Text style={st.stepUnit}>pc</Text>
            </View>
            <Pressable style={st.stepBtn} onPress={() => setLineQty(p.id, "SINGLE", inCart + 1)} accessibilityLabel="Increase">
              <Text style={st.stepTxt}>+</Text>
            </Pressable>
          </View>
        ) : (
          <Pressable
            style={st.addBtn}
            onPress={() => {
              // PROFILE GATE — buying is locked until the profile is complete
              // (My Account → Edit Profile finishes it); PDP/Cart/Checkout re-check
              if (customer?.profileComplete === false) {
                Alert.alert(
                  "Complete your profile first",
                  `Ordering unlocks once your profile is complete.${(customer.missingProfile ?? []).length ? `\n\nMissing: ${(customer.missingProfile ?? []).join(", ")}` : ""}\n\nGo to My Account → Edit Profile.`,
                );
                return;
              }
              addToCart(p, "SINGLE", 1);
            }}
          >
            <Text style={st.addBtnText}>Add Piece</Text>
          </Pressable>
        )}
      </Pressable>
    </View>
  );
}

const st = StyleSheet.create({
  card: {
    flex: 1,
    backgroundColor: C.white,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.lightGray,
    margin: 5,
    overflow: "hidden",
  },
  imgWrap: { position: "relative", backgroundColor: "#F9FAFB" },
  img: { width: "100%", aspectRatio: 1 },
  noImg: { alignItems: "center", justifyContent: "center" },
  noImgLogo: { width: 44, height: 44, opacity: 0.35 },
  badgeCol: { position: "absolute", left: 0, top: 8, gap: 4 },
  pill: {
    borderTopRightRadius: 999,
    borderBottomRightRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
    fontSize: 10.5,
    fontWeight: "700",
    overflow: "hidden",
  },
  glow: { position: "absolute", right: 6, top: 6, width: 14, height: 14, borderRadius: 7, backgroundColor: "rgba(16,185,129,0.35)", alignItems: "center", justifyContent: "center" },
  glowCore: { width: 10, height: 10, borderRadius: 5, backgroundColor: C.green, borderWidth: 2, borderColor: C.white },
  info: { padding: 12, gap: 2 },
  company: { fontSize: 10.5, fontWeight: "600", color: C.amber, textTransform: "uppercase", letterSpacing: 0.4 },
  name: { fontSize: 13.5, fontWeight: "500", color: C.ink, lineHeight: 17, minHeight: 34 },
  packRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 2 },
  packLine: { fontSize: 10.5, color: C.gray },
  rating: { fontSize: 10.5, fontWeight: "800", color: C.green },
  priceRow: { flexDirection: "row", alignItems: "baseline", gap: 5, marginTop: 5 },
  price: { fontSize: 18, fontWeight: "800", color: C.ink },
  per: { fontSize: 10.5, fontWeight: "600", color: "#9CA3AF" },
  mrp: { fontSize: 11.5, color: "#9CA3AF", textDecorationLine: "line-through" },
  rateBox: { backgroundColor: "#F9FAFB", borderRadius: 8, paddingHorizontal: 8, paddingVertical: 6, marginTop: 6, gap: 4 },
  rateRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  rateRowDivided: { borderTopWidth: 1, borderTopColor: "#E5E7EB", paddingTop: 4 },
  rateLabel: { fontSize: 9, fontWeight: "700", color: C.gray, textTransform: "uppercase", letterSpacing: 0.5 },
  rateVal: { fontSize: 13, fontWeight: "900", color: C.ink, fontVariant: ["tabular-nums"] },
  ratePer: { fontSize: 10, fontWeight: "600", color: "#9CA3AF" },
  onRequest: { fontSize: 11, fontWeight: "600", color: C.gray },
  addBtn: { backgroundColor: C.ink, borderRadius: 8, paddingVertical: 9, alignItems: "center", justifyContent: "center", marginTop: 8 },
  addBtnText: { color: C.yellow, fontSize: 12, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.5 },
  addBtnOff: { backgroundColor: "#D1D5DB" },
  addBtnOffText: { color: "#4B5563", fontSize: 12, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.5 },
  stepper: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: C.yellow, borderRadius: 8, marginTop: 8, overflow: "hidden" },
  stepBtn: { paddingHorizontal: 12, paddingVertical: 7 },
  stepTxt: { fontSize: 16, fontWeight: "900", color: C.ink },
  stepInput: { flexDirection: "row", alignItems: "center" },
  stepUnit: { fontSize: 10, fontWeight: "700", color: C.ink, paddingRight: 2 },
});
