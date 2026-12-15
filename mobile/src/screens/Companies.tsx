/** Browse Companies — bottom-tab directory of every company that has active
 *  products (A→Z with counts). Tapping a company opens the product list
 *  filtered to it, exactly like browsing on the website. */
import React, { useEffect, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { endpoints, type Company } from "../lib/api";
import { C, ErrorNote, Spacing } from "../components/ui";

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
        contentContainerStyle={{ padding: Spacing.l }}
        ListHeaderComponent={
          <Text style={st.h1}>{loading ? "Loading companies…" : `${companies.length} companies`}</Text>
        }
        renderItem={({ item: c }) => (
          <Pressable
            style={({ pressed }) => [st.row, pressed && { opacity: 0.85 }]}
            onPress={() => navigation.navigate("ProductList", { params: { company: c.name }, title: c.name })}
          >
            <View style={st.avatar}>
              <Text style={st.avatarText}>{c.name.slice(0, 2).toUpperCase()}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={st.name} numberOfLines={1}>{c.name}</Text>
              <Text style={st.count}>{c.count} product{c.count === 1 ? "" : "s"}</Text>
            </View>
            <Text style={st.chevron}>›</Text>
          </Pressable>
        )}
        ListFooterComponent={
          !loading && companies.length === 0 && !err ? (
            <Text style={st.empty}>No companies to browse yet.</Text>
          ) : undefined
        }
      />
    </View>
  );
}

const st = StyleSheet.create({
  h1: { fontSize: 17, fontWeight: "900", color: C.ink, marginBottom: Spacing.m },
  row: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: C.white,
    borderWidth: 1,
    borderColor: C.lightGray,
    borderRadius: 14,
    padding: Spacing.m,
    marginBottom: Spacing.s,
    gap: Spacing.m,
  },
  avatar: { width: 46, height: 46, borderRadius: 12, backgroundColor: C.ink, alignItems: "center", justifyContent: "center" },
  avatarText: { color: C.yellow, fontWeight: "900", fontSize: 14 },
  name: { fontSize: 14.5, fontWeight: "800", color: C.ink },
  count: { fontSize: 11.5, color: C.gray, marginTop: 2 },
  chevron: { fontSize: 22, color: "#9CA3AF", fontWeight: "900" },
  empty: { textAlign: "center", color: C.gray, padding: Spacing.xl, fontSize: 13 },
});
