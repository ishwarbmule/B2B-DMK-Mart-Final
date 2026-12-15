/** Browse Companies — bottom-tab directory of every company that has active
 *  products, laid out as a TWO-COLUMN logo grid like the website's brand
 *  directory: white card, the company's logo (Cloudinary raster via
 *  /api/companies → Brand.logo match) or an initials tile, the company name
 *  and its live product count. Tapping a company opens the product list
 *  filtered to it, exactly like browsing on the website. */
import React, { useEffect, useState } from "react";
import { FlatList, Image, Pressable, StyleSheet, Text, View } from "react-native";
import { endpoints, type Company } from "../lib/api";
import { C, ErrorNote, Spacing } from "../components/ui";
import { cdn } from "../lib/img";

export function CompaniesScreen({ navigation }: { navigation: { navigate: (s: string, p?: unknown) => void } }) {
  const [companies, setCompanies] = useState<Company[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");

  useEffect(() => {
    (async () => {
      try {
        const r = await endpoints.companies();
        setCompanies(r.companies ?? []);
      } catch (e) {
        setErr(e instanceof Error ? e.message : "Could not load companies");
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <ErrorNote msg={err} />
      <FlatList
        data={companies}
        keyExtractor={(c) => c.name}
        numColumns={2}
        columnWrapperStyle={{ justifyContent: "space-between", gap: CARD_GAP }}
        contentContainerStyle={{ padding: Spacing.l, paddingBottom: Spacing.xl * 2 }}
        ListHeaderComponent={
          <View style={st.headRow}>
            <Text style={st.h1}>All companies</Text>
            <Text style={st.h1Count}>{loading ? "…" : `${companies.length}`}</Text>
          </View>
        }
        renderItem={({ item: c }) => {
          const logo = cdn(c.logo ?? "", 200);
          return (
            <Pressable
              style={({ pressed }) => [st.card, pressed && { opacity: 0.85 }]}
              onPress={() => navigation.navigate("ProductList", { params: { company: c.name }, title: c.name })}
            >
              <View style={st.logoWrap}>
                {logo ? (
                  <Image source={{ uri: logo }} style={st.logo} resizeMode="contain" />
                ) : (
                  <Text style={st.logoText}>{c.name.slice(0, 2).toUpperCase()}</Text>
                )}
              </View>
              <Text style={st.name} numberOfLines={2}>{c.name}</Text>
              <Text style={st.count}>
                {c.count} product{c.count === 1 ? "" : "s"}
              </Text>
            </Pressable>
          );
        }}
        ListFooterComponent={
          loading ? (
            <View style={st.skeletonWrap}>
              {[0, 1, 2, 3].map((i) => (
                <View key={i} style={st.skeletonCard} />
              ))}
            </View>
          ) : !loading && companies.length === 0 && !err ? (
            <Text style={st.empty}>No companies to browse yet.</Text>
          ) : undefined
        }
      />
    </View>
  );
}

const CARD_GAP = 10;

const st = StyleSheet.create({
  headRow: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", marginBottom: Spacing.m },
  h1: { fontSize: 17, fontWeight: "900", color: C.ink },
  h1Count: { fontSize: 13, fontWeight: "800", color: C.gray },
  card: {
    flex: 1,
    backgroundColor: C.white,
    borderWidth: 1,
    borderColor: C.lightGray,
    borderRadius: 14,
    padding: Spacing.m,
    marginBottom: CARD_GAP,
    alignItems: "center",
    minHeight: 168,
  },
  logoWrap: {
    width: 76,
    height: 76,
    borderRadius: 14,
    backgroundColor: "#F9FAFB",
    borderWidth: 1,
    borderColor: "#F3F4F6",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 10,
    overflow: "hidden",
  },
  logo: { width: 60, height: 60 },
  logoText: { color: C.ink, fontWeight: "900", fontSize: 22, letterSpacing: 1 },
  name: { fontSize: 13, fontWeight: "800", color: C.ink, textAlign: "center", minHeight: 34, lineHeight: 17 },
  count: { fontSize: 11, color: C.gray, marginTop: 2, fontWeight: "700" },
  skeletonWrap: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between" },
  skeletonCard: { width: "49%", height: 168, borderRadius: 14, backgroundColor: "#F3F4F6", marginBottom: CARD_GAP },
  empty: { textAlign: "center", color: C.gray, padding: Spacing.xl, fontSize: 13 },
});
