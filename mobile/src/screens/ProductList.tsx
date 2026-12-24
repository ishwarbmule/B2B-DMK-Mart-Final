/** Product list — used for search results, category browsing, brand pages and
 *  flag sections. Server-side pagination, honest per-godown stock dot.
 *
 *  COMPANY MODE — opened from the Companies tab (params.company set) the screen
 *  additionally shows END-LEVEL CATEGORY chips: the leaf categories available
 *  inside that company (resolved from the admin catalog tree), picking one
 *  narrows the grid server-side via the products API ?end=<id> — the same
 *  behaviour the Ready to Dispatch screen already has. */
import React, { useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { endpoints, type ApiProduct } from "../lib/api";
import { useApp } from "../store/app";
import { C, ErrorNote, Spacing } from "../components/ui";
import { ProductCard } from "../components/ProductCard";

type Nav = {
  route: { params: { params?: Record<string, unknown>; title?: string; query?: string } };
  navigation: { setOptions: (o: unknown) => void; navigate: (s: string, p?: unknown) => void };
};

export function ProductListScreen({ route, navigation }: Nav) {
  const base = route.params?.params ?? {};
  const fixedQuery = route.params?.query ?? "";
  const title = route.params?.title ?? "Products";
  const { catalog } = useApp();
  const [q, setQ] = useState(fixedQuery);
  const [end, setEnd] = useState(""); // end-level category filter (company mode; "" = all)
  const [ends, setEnds] = useState<{ id: string; name: string }[]>([]); // chip options for this company
  const [products, setProducts] = useState<ApiProduct[]>([]);
  const [page, setPage] = useState(1);
  const [pages, setPagePages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [err, setErr] = useState("");
  const isCompany = Boolean(base.company);

  useEffect(() => {
    navigation.setOptions({ title });
  }, [title, navigation]);

  /** endId → display name from the catalog tree (tops → mids → ends) */
  const endNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of catalog?.tops ?? []) {
      for (const m of t.mids ?? []) {
        for (const e of m.ends ?? []) map.set(e.id, e.name);
      }
    }
    return map;
  }, [catalog]);

  /** collect the end-level categories present in the given products */
  const collectEnds = (list: ApiProduct[]): { id: string; name: string }[] => {
    const ids: string[] = [];
    for (const p of list) if (p.endId && !ids.includes(p.endId)) ids.push(p.endId);
    return ids.map((id) => ({ id, name: endNames.get(id) ?? id }));
  };

  const load = async (p: number, replace: boolean) => {
    if (p === 1) setLoading(true);
    else setMore(true);
    setErr("");
    try {
      const r = await endpoints.products({ ...base, q, page: p, limit: 24, ...(end ? { end } : {}) });
      setProducts((cur) => (replace ? r.products : [...cur, ...r.products]));
      setPage(r.page);
      setPagePages(r.pages);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load products");
    } finally {
      setLoading(false);
      setMore(false);
    }
  };

  useEffect(() => {
    const t = setTimeout(() => load(1, true), 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, JSON.stringify(base), end]);

  // new scope (different company / different entry point) → drop the old category pick
  useEffect(() => {
    setEnd("");
    setEnds([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(base)]);

  // END-LEVEL FACETS — two light fetches without the end filter so the chips
  // list every leaf category this company actually stocks (not just page 1)
  useEffect(() => {
    if (!isCompany) return;
    let dead = false;
    (async () => {
      try {
        const [a, b] = await Promise.all([
          endpoints.products({ ...base, q: "", page: 1, limit: 60 }).catch(() => null),
          endpoints.products({ ...base, q: "", page: 2, limit: 60 }).catch(() => null),
        ]);
        if (dead) return;
        setEnds(collectEnds([...(a?.products ?? []), ...(b?.products ?? [])]));
      } catch {
        /* chips are optional — keep whatever loaded */
      }
    })();
    return () => {
      dead = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(base), endNames]);

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <View style={{ padding: Spacing.l, paddingBottom: 0 }}>
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="Search products, brands, SKU…"
          placeholderTextColor="#9CA3AF"
          style={st.search}
        />
      </View>
      {isCompany && ends.length > 0 && <EndChipRow ends={ends} end={end} onPick={setEnd} />}
      <ErrorNote msg={err} />
      <FlatList
        data={products}
        numColumns={2}
        keyExtractor={(p) => p.id}
        contentContainerStyle={{ padding: Spacing.l - 4 }}
        renderItem={({ item }) => (
          <ProductCard p={item} onOpen={() => navigation.navigate("ProductDetail", { product: item })} />
        )}
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          if (!loading && !more && page < pages) load(page + 1, false);
        }}
        ListFooterComponent={
          loading ? (
            <Text style={st.foot}>Loading products…</Text>
          ) : more ? (
            <Text style={st.foot}>Loading more…</Text>
          ) : products.length === 0 && !err ? (
            <Text style={st.foot}>No products found.</Text>
          ) : undefined
        }
      />
    </View>
  );
}

/** END-LEVEL CATEGORY chips — the leaf categories of the current company;
 *  selecting one narrows the list server-side (products API ?end=<id>).
 *  Same pattern as the Ready to Dispatch screen. */
function EndChipRow({
  ends,
  end,
  onPick,
}: {
  ends: { id: string; name: string }[];
  end: string;
  onPick: (id: string) => void;
}) {
  return (
    <View style={{ marginHorizontal: Spacing.l, marginTop: 8 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingVertical: 2 }}>
        <Pressable style={[st.endChip, !end && st.endChipOn]} onPress={() => onPick("")}>
          <Text style={[st.endChipText, !end && st.endChipTextOn]}>All categories</Text>
        </Pressable>
        {ends.map((e) => (
          <Pressable key={e.id} style={[st.endChip, end === e.id && st.endChipOn]} onPress={() => onPick(e.id)}>
            <Text style={[st.endChipText, end === e.id && st.endChipTextOn]} numberOfLines={1}>
              {e.name}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

const st = StyleSheet.create({
  search: { backgroundColor: C.white, borderWidth: 1, borderColor: C.lightGray, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, fontSize: 14.5, color: C.ink },
  endChip: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: C.amber,
    backgroundColor: "#FFFBEB",
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginRight: 8,
  },
  endChipOn: { backgroundColor: C.amber, borderColor: C.amber },
  endChipText: { fontSize: 11.5, fontWeight: "800", color: "#92400E", maxWidth: 160 },
  endChipTextOn: { color: C.white },
  foot: { textAlign: "center", color: C.gray, padding: Spacing.l, fontSize: 13 },
});
