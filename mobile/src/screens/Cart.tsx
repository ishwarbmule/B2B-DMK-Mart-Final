/** Cart — a native mirror of the website cart drawer (no webview):
 *  fulfilment mode cards (respecting the rates the admin hid for this buyer),
 *  line rows with MANUAL quantity typing, the estimate note, and ONE amount —
 *  "Total Amount" (owner rule: no breakdown, delivery charges are never shown
 *  or added here; the final estimate is generated per pickup/delivery
 *  selection at checkout). */
import React, { useEffect, useState } from "react";
import { FlatList, Image, Pressable, StyleSheet, Text, View } from "react-native";
import { formatINR, piecesForUnit, unitPriceForLine } from "../lib/pricing";
import { useApp, cartCount } from "../store/app";
import { profileGate } from "../lib/gate";
import { Btn, C, Spacing } from "../components/ui";
import { QtyInput } from "../components/QtyInput";
import type { Fulfillment } from "../lib/pricing";

export function CartScreen({ route, navigation }: { route?: { params?: { fulfillment?: string } }; navigation: { navigate: (s: string, p?: unknown) => void } }) {
  const { cart, setLineQty, customer } = useApp();
  const tier = customer?.tier || "tier2";
  const pickupOff = !!customer?.pickupHidden;
  const deliveryOff = !!customer?.deliveryHidden;
  const bothHidden = pickupOff && deliveryOff;
  const [fulfillment, setFulfillment] = useState<Fulfillment>(
    deliveryOff && !pickupOff ? "PICKUP" : "DELIVERY",
  );
  // the product page's PICKUP / DELIVERY card choice rides in here — the cart
  // opens with exactly the mode the buyer selected (website parity)
  const routeFulfillment = route?.params?.fulfillment;
  useEffect(() => {
    if (routeFulfillment === "PICKUP" && !pickupOff) setFulfillment("PICKUP");
    else if (routeFulfillment === "DELIVERY" && !deliveryOff) setFulfillment("DELIVERY");
  }, [routeFulfillment, pickupOff, deliveryOff]);

  // owner rule — the cart shows ONE amount: items only, no delivery charge,
  // no breakdown (the checkout estimate is authoritative)
  const totalAmount = cart.reduce(
    (sum, l) => sum + (bothHidden ? 0 : unitPriceForLine(l.product, tier, l.unitType, fulfillment) * l.qty),
    0,
  );
  const totalPieces = cart.reduce((n, l) => n + piecesForUnit(l.unitType, l.product.packQty, l.product.piecesPerBox) * l.qty, 0);

  if (cart.length === 0) {
    return (
      <View style={st.empty}>
        <Text style={{ fontSize: 44 }}>🛒</Text>
        <Text style={st.emptyTitle}>Your cart is empty</Text>
        <Text style={st.emptyBody}>Add products from the home screen or search.</Text>
        <View style={{ marginTop: Spacing.l, width: 180 }}>
          <Btn label="Start shopping" onPress={() => navigation.navigate("Main", { screen: "Home" })} />
        </View>
      </View>
    );
  }

  const modes: { mode: Fulfillment; title: string; sub: string; off: boolean }[] = [
    { mode: "PICKUP", title: "Pickup", sub: "Pack rates · collect from godown", off: pickupOff },
    { mode: "DELIVERY", title: "Delivery", sub: "Piece rates · to your shop", off: deliveryOff },
  ];
  const visibleModes = modes.filter((m) => !m.off);

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <FlatList
        data={cart}
        keyExtractor={(l, i) => l.product.id + l.unitType + i}
        contentContainerStyle={{ padding: Spacing.l, paddingBottom: Spacing.xl }}
        ListHeaderComponent={
          bothHidden ? (
            <View style={st.onRequestCard}>
              <Text style={st.onRequestTitle}>Pricing on request</Text>
              <Text style={st.onRequestBody}>Pickup and delivery pricing are not shown on your account — contact us and we will take your order.</Text>
            </View>
          ) : (
            <View style={st.modeRow}>
              {visibleModes.map((m) => (
                <Pressable
                  key={m.mode}
                  onPress={() => setFulfillment(m.mode)}
                  style={[st.modeCard, fulfillment === m.mode && st.modeCardOn, visibleModes.length === 1 && { flex: 1 }]}
                >
                  <Text style={[st.modeTitle, fulfillment === m.mode && { color: C.ink }]}>{m.title}</Text>
                  <Text style={st.modeSub}>{m.sub}</Text>
                </Pressable>
              ))}
            </View>
          )
        }
        renderItem={({ item: l }) => {
          const rate = bothHidden ? 0 : unitPriceForLine(l.product, tier, l.unitType, fulfillment);
          const pieces = piecesForUnit(l.unitType, l.product.packQty, l.product.piecesPerBox);
          return (
            <View style={st.line}>
              {l.product.image ? <Image source={{ uri: l.product.image }} style={st.lineImg} /> : <View style={[st.lineImg, st.lineImgPh]} />}
              <View style={{ flex: 1, paddingLeft: Spacing.m }}>
                <Text style={st.lineCompany} numberOfLines={1}>{l.product.company || l.product.brand?.name || ""}</Text>
                <Text style={st.lineName} numberOfLines={2}>{l.product.name}</Text>
                <Text style={st.lineSub}>
                  {pieces} pcs × {l.qty} {l.unitType === "SINGLE" ? "pc" : "pack"}
                  {bothHidden ? "" : ` · ${formatINR(rate)}/${l.unitType === "SINGLE" ? "pc" : "pack"}`}
                </Text>
                <View style={{ flexDirection: "row", alignItems: "center", marginTop: 8, gap: 12 }}>
                  <View style={st.stepper}>
                    <Text style={st.stepBtn} onPress={() => setLineQty(l.product.id, l.unitType, l.qty - 1)}>−</Text>
                    <QtyInput value={l.qty} onCommit={(n) => setLineQty(l.product.id, l.unitType, n)} width={34} fontSize={12} />
                    <Text style={st.stepBtn} onPress={() => setLineQty(l.product.id, l.unitType, l.qty + 1)}>+</Text>
                  </View>
                  <Text style={st.lineTotal}>{bothHidden ? "—" : formatINR(rate * l.qty)}</Text>
                  <Text style={st.remove} onPress={() => setLineQty(l.product.id, l.unitType, 0)}>Remove</Text>
                </View>
              </View>
            </View>
          );
        }}
        ListFooterComponent={
          <View style={st.noteCard}>
            <Text style={st.noteText}>
              You will get your estimate as per your selection of <Text style={{ fontWeight: "900" }}>pickup</Text> or{" "}
              <Text style={{ fontWeight: "900" }}>delivery</Text> options. Rates &amp; charges are applied automatically — no payment
              needed now.
            </Text>
          </View>
        }
      />

      {/* ONE amount — the web cart's owner rule (no delivery-charge row, no breakdown) */}
      <View style={st.summary}>
        <View style={st.totalCard}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Text style={st.totalLabel}>Total Amount</Text>
            <Text style={st.totalVal}>{bothHidden ? "—" : formatINR(totalAmount)}</Text>
          </View>
          <Text style={st.totalSub}>
            {cartCount(cart)} line{cart.length === 1 ? "" : "s"} · {totalPieces} pcs — final estimate as per pickup / delivery selection
          </Text>
        </View>
        <View style={{ marginTop: Spacing.m }}>
          <Btn
            label="Proceed to checkout"
            kind="dark"
            disabled={bothHidden}
            onPress={() => {
              // PROFILE GATE — checkout opens only for complete profiles
              if (!profileGate(customer, () => navigation.navigate("EditProfile"))) return;
              navigation.navigate("Checkout", { fulfillment });
            }}
          />
        </View>
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  modeRow: { flexDirection: "row", gap: Spacing.s, marginBottom: Spacing.m },
  modeCard: { flex: 1, borderWidth: 2, borderColor: C.lightGray, backgroundColor: C.white, borderRadius: 12, padding: Spacing.m },
  modeCardOn: { borderColor: C.ink, backgroundColor: "#FEF9C3" },
  modeTitle: { fontSize: 14, fontWeight: "900", color: C.gray },
  modeSub: { fontSize: 10.5, color: C.gray, marginTop: 3 },
  onRequestCard: { borderWidth: 1.5, borderStyle: "dashed", borderColor: C.lightGray, backgroundColor: "#F9FAFB", borderRadius: 12, padding: Spacing.m, marginBottom: Spacing.m },
  onRequestTitle: { fontSize: 13.5, fontWeight: "900", color: C.ink },
  onRequestBody: { fontSize: 11, color: C.gray, marginTop: 4, lineHeight: 15 },
  line: { flexDirection: "row", backgroundColor: C.white, borderRadius: 14, borderWidth: 1, borderColor: C.lightGray, padding: Spacing.m, marginBottom: Spacing.s },
  lineImg: { width: 72, height: 72, borderRadius: 10, backgroundColor: "#F3F4F6" },
  lineImgPh: {},
  lineCompany: { fontSize: 10, fontWeight: "800", color: C.amber, textTransform: "uppercase", letterSpacing: 0.4 },
  lineName: { fontWeight: "800", color: C.ink, fontSize: 13.5 },
  lineSub: { fontSize: 11, color: C.gray, marginTop: 2 },
  lineTotal: { fontWeight: "900", color: C.ink, fontSize: 14 },
  remove: { color: C.red, fontWeight: "800", fontSize: 12, marginLeft: "auto" },
  stepper: { flexDirection: "row", alignItems: "center", backgroundColor: C.yellow, borderRadius: 10, overflow: "hidden" },
  stepBtn: { fontSize: 19, fontWeight: "900", color: C.ink, paddingHorizontal: 10, paddingVertical: 5 },
  noteCard: { backgroundColor: "#FEF9C3", borderColor: "#FDE047", borderWidth: 1, borderRadius: 12, padding: Spacing.m, marginTop: Spacing.s },
  noteText: { fontSize: 11.5, color: "#3F3F46", lineHeight: 16 },
  summary: { backgroundColor: C.white, borderTopWidth: 1, borderTopColor: C.lightGray, padding: Spacing.l },
  totalCard: { backgroundColor: C.bg, borderWidth: 1, borderColor: C.lightGray, borderRadius: 12, padding: Spacing.m },
  totalLabel: { fontSize: 15.5, fontWeight: "900", color: C.ink },
  totalVal: { fontSize: 20, fontWeight: "900", color: C.ink },
  totalSub: { fontSize: 10, fontWeight: "700", color: "#9CA3AF", marginTop: 4 },
  empty: { flex: 1, backgroundColor: C.bg, alignItems: "center", justifyContent: "center", padding: Spacing.xl },
  emptyTitle: { fontSize: 18, fontWeight: "900", color: C.ink, marginTop: Spacing.m },
  emptyBody: { fontSize: 13, color: C.gray, marginTop: 4 },
});
