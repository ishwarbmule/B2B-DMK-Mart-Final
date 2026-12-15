/** Catalog product card — a faithful native mirror of the website card
 *  (owner rules, no webview):
 *   • headline price = the product's FIXED delivery rate (or the buyer's own
 *     tier pickup price when the admin hid delivery pricing for them); with
 *     BOTH rates hidden the card shows "Pricing on request" and no number
 *   • Deal / Hot / Top pills, % OFF badge, in-stock glow dot
 *   • Pickup row = buyer's own tier piece price · Delivery row = fixed rate
 *   • MANUAL QUANTITY — type the exact number, then add as Piece or Pack. */
import React, { useState } from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import type { ApiProduct } from "../lib/api";
import { deliveryUnitPrice, discountPct, formatINR, pickupUnitPrice } from "../lib/pricing";
import { C } from "./ui";
import { useApp } from "../store/app";
import { QtyInput } from "./QtyInput";

export function ProductCard({ p, onOpen }: { p: ApiProduct; onOpen: () => void }) {
  const { customer, addToCart } = useApp();
  const tier = customer?.tier || "tier2";
  const [qty, setQty] = useState(1);

  const mrp = p.locPrice?.mrp ?? p.mrp;
  const piece = pickupUnitPrice(p, tier, "SINGLE");
  const dealActive = p.isDeal && (p.dealPrice ?? 0) > 0;
  const pickupPrice = dealActive ? Math.min(piece, p.dealPrice ?? piece) : piece;
  const deliveryPiece = deliveryUnitPrice(p, tier, "SINGLE");

  const pickupOff = !!p.pickupHidden;
  const deliveryOff = !!p.deliveryHidden;
  const bothHidden = pickupOff && deliveryOff;
  // headline = the FIXED delivery rate (owner rule) — but a delivery-hidden
  // buyer sees their pickup price up top instead
  const headline = bothHidden ? 0 : deliveryOff ? pickupPrice : dealActive ? (p.dealPrice ?? deliveryPiece) : deliveryPiece;
  const disc = bothHidden ? 0 : discountPct(mrp, headline);
  const packPieces = Math.max(1, p.packQty || 1);

  return (
    <View style={st.card}>
      <Pressable onPress={onOpen} style={st.imgWrap}>
        {p.image ? (
          <Image source={{ uri: p.image }} style={st.img} resizeMode="cover" />
        ) : (
          <View style={[st.img, st.noImg]}>
            <Text style={{ fontSize: 30 }}>🧺</Text>
          </View>
        )}
        {/* badges — top-left stack, same order as the web card */}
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
        <Text style={st.packLine}>Pack of {packPieces}{p.unit && p.unit !== "PCS" ? ` · ${p.unit}` : ""}</Text>

        <View style={{ marginTop: 6 }}>
          {bothHidden ? (
            <Text style={st.onRequest}>Pricing on request</Text>
          ) : (
            <>
              <View style={st.priceRow}>
                <Text style={st.price}>{formatINR(headline)}</Text>
                <Text style={st.per}>/pc</Text>
                {mrp > headline ? <Text style={st.mrp}>{formatINR(mrp)}</Text> : null}
              </View>
              <Text style={st.rateLine}>
                {!pickupOff ? `Pickup ${formatINR(pickupPrice)}/pc` : null}
                {!pickupOff && !deliveryOff ? " · " : null}
                {!deliveryOff ? `Delivery ${formatINR(deliveryPiece)}/pc` : null}
              </Text>
            </>
          )}
        </View>

        {/* manual quantity + add-as-Piece / add-as-Pack */}
        <View style={st.actions}>
          <View style={st.qtyBox}>
            <Pressable style={st.stepBtn} onPress={() => setQty(Math.max(1, qty - 1))}>
              <Text style={st.stepTxt}>−</Text>
            </Pressable>
            <QtyInput value={qty} onCommit={setQty} width={38} />
            <Pressable style={st.stepBtn} onPress={() => setQty(qty + 1)}>
              <Text style={st.stepTxt}>+</Text>
            </Pressable>
          </View>
          {!bothHidden ? (
            <>
              <Pressable style={[st.addBtn, { backgroundColor: C.yellow }]} onPress={() => addToCart(p, "SINGLE", qty)}>
                <Text style={st.addBtnText}>Piece</Text>
              </Pressable>
              <Pressable style={[st.addBtn, { backgroundColor: C.ink }]} onPress={() => addToCart(p, "PACK", qty)}>
                <Text style={[st.addBtnText, { color: C.yellow }]}>Pack</Text>
              </Pressable>
            </>
          ) : (
            <Pressable style={[st.addBtn, { backgroundColor: C.ink, flex: 1 }]} onPress={onOpen}>
              <Text style={[st.addBtnText, { color: C.yellow }]}>View</Text>
            </Pressable>
          )}
        </View>
      </Pressable>
    </View>
  );
}

const st = StyleSheet.create({
  card: {
    flex: 1,
    backgroundColor: C.white,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.lightGray,
    margin: 4,
    overflow: "hidden",
  },
  imgWrap: { position: "relative", backgroundColor: "#F3F4F6" },
  img: { width: "100%", aspectRatio: 1 },
  noImg: { alignItems: "center", justifyContent: "center" },
  badgeCol: { position: "absolute", left: 0, top: 8, gap: 4 },
  pill: {
    borderTopRightRadius: 999,
    borderBottomRightRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
    fontSize: 10,
    fontWeight: "900",
    overflow: "hidden",
  },
  glow: { position: "absolute", right: 8, top: 8, width: 14, height: 14, borderRadius: 7, backgroundColor: "rgba(16,185,129,0.35)", alignItems: "center", justifyContent: "center" },
  glowCore: { width: 10, height: 10, borderRadius: 5, backgroundColor: C.green, borderWidth: 2, borderColor: C.white },
  info: { padding: 10 },
  company: { fontSize: 10.5, fontWeight: "800", color: C.amber, textTransform: "uppercase", letterSpacing: 0.4 },
  name: { fontSize: 13.5, fontWeight: "700", color: C.ink, marginTop: 3, minHeight: 34 },
  packLine: { fontSize: 10.5, color: C.gray, marginTop: 3 },
  priceRow: { flexDirection: "row", alignItems: "baseline", gap: 4 },
  price: { fontSize: 17, fontWeight: "900", color: C.ink },
  per: { fontSize: 10.5, fontWeight: "700", color: "#9CA3AF" },
  mrp: { fontSize: 11, color: "#9CA3AF", textDecorationLine: "line-through", marginLeft: 4 },
  rateLine: { fontSize: 10.5, color: C.gray, marginTop: 3 },
  onRequest: { fontSize: 13, fontWeight: "900", color: C.gray },
  actions: { flexDirection: "row", gap: 6, marginTop: 8, alignItems: "center" },
  qtyBox: { flexDirection: "row", alignItems: "center", backgroundColor: C.yellow, borderRadius: 9, overflow: "hidden" },
  stepBtn: { paddingHorizontal: 8, paddingVertical: 5 },
  stepTxt: { fontSize: 16, fontWeight: "900", color: C.ink },
  addBtn: { flex: 1, borderRadius: 9, paddingVertical: 8, alignItems: "center" },
  addBtnText: { fontSize: 12.5, fontWeight: "900", color: C.ink },
});
