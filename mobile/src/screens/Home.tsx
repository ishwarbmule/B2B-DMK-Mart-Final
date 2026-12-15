/**
 * Home — the WEBSITE homepage rendered natively, section by section.
 *
 * Order / visibility / titles / colours come from the admin Homepage Editor
 * (Website Management → Homepage Editor → settings.home_sections) — the exact
 * same JSON the website parses. Every section below mirrors the web one:
 *   offerHero · brandStrip · categoryGrid · dealsRail (+coupon ticker) ·
 *   tabbedShowcase · adsStrip · allProducts · deptCards · trustStrip · howItWorks
 * plus the automatic offer banner + sale marquee from Offers & Campaigns.
 * The greeting header + search stand in for the site's mobile header bar.
 */
import React, { useEffect, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useApp } from "../store/app";
import { endpoints } from "../lib/api";
import { C, Spacing, styles as ui } from "../components/ui";
import {
  AdsStripSection,
  AllProductsSection,
  BrandStripSection,
  CategoryGridSection,
  DealsRailSection,
  DeptCardsSection,
  HeroSliderSection,
  HowItWorksSection,
  OfferBlock,
  TabbedShowcaseSection,
  TrustStripSection,
  makeTextFn,
  parseSections,
  type OpenList,
} from "./home-sections";

export function HomeScreen({ navigation }: { navigation: { navigate: (s: string, p?: unknown) => void } }) {
  const { catalog, catalogRefreshing, loadCatalog, warehouse, customer } = useApp();
  const [live, setLive] = useState<{ o: Record<string, string>; d: Record<string, string> }>({ o: {}, d: {} });
  const [refreshing, setRefreshing] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!catalog) loadCatalog().catch(() => {});
    // admin live-edited texts (same source the website's LiveText uses)
    endpoints
      .siteContent()
      .then((d) => setLive({ o: d.overrides ?? {}, d: d.defaults ?? {} }))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const t = makeTextFn(live.o, live.d);
  const sections = parseSections(catalog?.settings?.home_sections);
  const openList: OpenList = (params, title) => navigation.navigate("ProductList", { params, title });

  const load = async () => {
    setErr("");
    setRefreshing(true);
    try {
      await loadCatalog();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load the store");
    } finally {
      setRefreshing(false);
    }
  };

  const offer = catalog?.activeOffer ?? null;
  const bodyEmpty =
    catalog && (catalog.sliders ?? []).length === 0 && (catalog.brands ?? []).length === 0 && (catalog.tops ?? []).length === 0;

  return (
    <ScrollView
      style={{ backgroundColor: C.bg, flex: 1 }}
      contentContainerStyle={{ paddingHorizontal: Spacing.xl, paddingTop: Spacing.s, paddingBottom: Spacing.xl * 2 }}
      removeClippedSubviews
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={load} />}
    >
      {/* header greeting — the app's stand-in for the site header bar */}
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <View>
          <Text style={{ fontSize: 11, fontWeight: "800", color: C.gray, textTransform: "uppercase", letterSpacing: 0.5 }}>
            {customer?.shopName || "Welcome"}
          </Text>
          <Text style={{ fontSize: 18, fontWeight: "900", color: C.ink }}>{customer?.name ?? ""}</Text>
        </View>
        <Pressable style={st.whChip} onPress={() => navigation.navigate("WarehouseSelect")}>
          <Text style={st.whChipText}>{warehouse?.name ?? "godown"} ›</Text>
        </Pressable>
      </View>

      {/* search */}
      <Pressable style={[ui.input, { marginTop: Spacing.l, flexDirection: "row", alignItems: "center" }]} onPress={() => navigation.navigate("Search", {})}>
        <Text style={{ color: "#9CA3AF", fontSize: 14.5 }}>Search products, brands, SKU…</Text>
      </Pressable>

      {err ? <Text style={st.err}>{err}</Text> : null}

      {!catalog ? (
        /* first-ever launch with no cache — friendly skeleton, not a stuck text line */
        <View style={{ marginTop: Spacing.l }}>
          <View style={st.skelHero} />
          <View style={st.skelRow}>
            {[0, 1].map((i) => (
              <View key={i} style={st.skelCard} />
            ))}
          </View>
          <Text style={st.loading}>{catalogRefreshing ? "Loading the store…" : ""}</Text>
        </View>
      ) : (
        <>
          {/* Offer banner + marquee — auto-renders only while an offer is live */}
          {offer ? (
            <View style={{ marginTop: Spacing.xl }}>
              <OfferBlock offer={offer} t={t} openList={openList} nav={navigation} />
            </View>
          ) : null}

          {sections.map((s) => {
            if (!s.visible) return null;
            let el: React.ReactNode = null;
            switch (s.id) {
              case "offerHero":
                el = <HeroSliderSection catalog={catalog} openList={openList} nav={navigation} />;
                break;
              case "brandStrip":
                el = <BrandStripSection catalog={catalog} cfg={s} t={t} openList={openList} nav={navigation} />;
                break;
              case "categoryGrid":
                el = <CategoryGridSection catalog={catalog} cfg={s} t={t} openList={openList} />;
                break;
              case "dealsRail":
                el = <DealsRailSection cfg={s} t={t} openList={openList} nav={navigation} coupons={catalog.homeCoupons ?? []} />;
                break;
              case "tabbedShowcase":
                el = <TabbedShowcaseSection catalog={catalog} openList={openList} nav={navigation} />;
                break;
              case "adsStrip":
                el = <AdsStripSection catalog={catalog} cfg={s} t={t} openList={openList} />;
                break;
              case "allProducts":
                el = <AllProductsSection catalog={catalog} cfg={s} t={t} nav={navigation} openList={openList} />;
                break;
              case "deptCards":
                el = <DeptCardsSection catalog={catalog} cfg={s} t={t} openList={openList} />;
                break;
              case "trustStrip":
                el = <TrustStripSection t={t} />;
                break;
              case "howItWorks":
                el = <HowItWorksSection cfg={s} t={t} />;
                break;
              default:
                el = null;
            }
            // sections with no data render nothing — exactly like the website
            return el ? (
              <View key={s.id} style={{ marginTop: Spacing.xl + 8 }}>{el}</View>
            ) : null;
          })}

          {bodyEmpty ? <Text style={st.loading}>No products in this godown yet.</Text> : null}
        </>
      )}
    </ScrollView>
  );
}

const st = StyleSheet.create({
  whChip: { backgroundColor: C.ink, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  whChipText: { color: C.yellow, fontSize: 11.5, fontWeight: "800" },
  err: { color: C.red, fontSize: 12.5, marginTop: Spacing.m, fontWeight: "600" },
  loading: { color: C.gray, textAlign: "center", marginTop: Spacing.l, fontSize: 13 },
  skelHero: { height: 300, borderRadius: 16, backgroundColor: "#F3F4F6", marginTop: Spacing.l },
  skelRow: { flexDirection: "row", gap: 10, marginTop: Spacing.xl },
  skelCard: { flex: 1, aspectRatio: 0.85, borderRadius: 12, backgroundColor: "#F3F4F6" },
});
