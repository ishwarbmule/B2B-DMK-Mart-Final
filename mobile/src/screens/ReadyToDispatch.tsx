/**
 * Ready to Dispatch — bottom-tab screen, company-wise like the website.
 *
 *  • ONE server fetch (flag=top, company-asc streaming — the same API order
 *    the website uses) → consecutive company runs → a SectionList with one
 *    section per company: header row (initials square · name · count) and the
 *    first 6 product cards in a 2-column grid + "View all N" which drops the
 *    buyer into that company's full paginated list.
 *  • FILTERS — search box (server-side q) + company chips (All · each company
 *    with its live product count) + END-LEVEL CATEGORY chips (the leaf
 *    categories of the dispatch-ready products, resolved from the catalog
 *    tree; selecting one narrows the grid server-side via ?end=).
 *  • Virtualised everywhere: the homepage crash came from mounting hundreds of
 *    cards at once — this list only mounts the sections on screen.
 */
import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  SectionList,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { endpoints, type ApiProduct, type Company } from "../lib/api";
import { useApp } from "../store/app";
import { C, ErrorNote, Spacing } from "../components/ui";
import { ProductCard } from "../components/ProductCard";
import { cdn } from "../lib/img";

type Nav = {
  navigation: { navigate: (s: string, p?: unknown) => void };
};

const PAGE = 24;
/** hard cap for the grouped "All companies" view — 8 server pages of 60 */
const ALL_PAGES_CAP = 8;
/** preview cards per company section in the grouped view */
const PREVIEW_PER_COMPANY = 6;

type Run = { key: string; company: string; count: number; items: ApiProduct[] };
type DispatchSection = {
  company: string;
  count: number;
  /** SectionList contract: each section's data is ONE row that carries the whole
   *  company grid — keeps the 2-column layout and still virtualises per company. */
  data: { items: ApiProduct[]; runKey: string }[];
};

export function ReadyToDispatchScreen({ navigation }: Nav) {
  const { catalog } = useApp();
  const [companies, setCompanies] = useState<Company[]>([]);
  const [company, setCompany] = useState<string>(""); // "" = all companies
  const [end, setEnd] = useState<string>(""); // end-level category id filter ("" = all)
  const [ends, setEnds] = useState<{ id: string; name: string }[]>([]); // chip options for the current scope
  const [qInput, setQInput] = useState(""); // what the buyer is typing
  const [q, setQ] = useState(""); // effective query — updates 350 ms after typing stops
  const [runs, setRuns] = useState<Run[]>([]);
  const [products, setProducts] = useState<ApiProduct[]>([]); // single-company mode
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [err, setErr] = useState("");
  /** bump to re-run the data fetches after a pull-to-refresh */
  const [nonce, setNonce] = useState(0);

  /** endId → name lookup from the catalog tree (tops → mids → ends) */
  const endNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of catalog?.tops ?? []) {
      for (const m of t.mids ?? []) {
        for (const e of m.ends ?? []) map.set(e.id, e.name);
      }
    }
    return map;
  }, [catalog]);

  /** collect the end-level categories of the given products into chip options */
  const collectEnds = (list: ApiProduct[]): { id: string; name: string }[] => {
    const ids: string[] = [];
    for (const p of list) if (p.endId && !ids.includes(p.endId)) ids.push(p.endId);
    return ids.map((id) => ({ id, name: endNames.get(id) ?? id }));
  };

  // company directory for the filter chips (live counts + logos)
  useEffect(() => {
    endpoints
      .companies()
      .then((r) => setCompanies(r.companies ?? []))
      .catch(() => {});
  }, []);

  // END-LEVEL FACETS — one light fetch per scope (no end filter) so the chips
  // always show every category available in the current company / all-companies
  // view, not just the filtered page
  useEffect(() => {
    let dead = false;
    (async () => {
      try {
        if (company) {
          const [a, b] = await Promise.all([
            endpoints.products({ flag: "top", company, limit: 60, page: 1, ...(q ? { q } : {}) }).catch(() => null),
            endpoints.products({ flag: "top", company, limit: 60, page: 2, ...(q ? { q } : {}) }).catch(() => null),
          ]);
          if (dead) return;
          setEnds(collectEnds([...(a?.products ?? []), ...(b?.products ?? [])]));
        } else {
          const a = await endpoints.products({ flag: "top", limit: 60, page: 1, ...(q ? { q } : {}) }).catch(() => null);
          if (dead) return;
          setEnds(collectEnds(a?.products ?? []));
        }
      } catch {
        /* chips are optional — keep whatever loaded */
      }
    })();
    return () => {
      dead = true;
    };
  }, [company, q, nonce, endNames]);

  // grouped company-wise view — the API streams company-asc, so consecutive
  // runs are whole companies (identical rule to the website's dispatch grid)
  useEffect(() => {
    if (company) return;
    let dead = false;
    setLoading(true);
    setErr("");
    (async () => {
      try {
        const first = await endpoints.products({ flag: "top", limit: 60, page: 1, ...(q ? { q } : {}), ...(end ? { end } : {}) });
        if (dead) return;
        const all: ApiProduct[] = [...(first.products ?? [])];
        const cap = Math.min(first.pages ?? 1, ALL_PAGES_CAP);
        for (let start = 2; start <= cap; start += 4) {
          const batch = await Promise.all(
            Array.from({ length: Math.min(4, cap - start + 1) }, (_, k) =>
              endpoints.products({ flag: "top", limit: 60, page: start + k, ...(q ? { q } : {}), ...(end ? { end } : {}) }).catch(() => null),
            ),
          );
          if (dead) return;
          for (const d of batch) if (d?.products?.length) all.push(...d.products);
        }
        if (dead) return;
        const seen = new Set<string>();
        const list = all.filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)));
        const grouped: Run[] = [];
        for (const p of list) {
          const fallback = !p.company || !p.company.trim();
          const name = fallback ? p.brand?.name || "DMK Mart" : p.company.trim();
          const last = grouped[grouped.length - 1];
          if (last && last.company === name) {
            last.count += 1;
            if (last.items.length < PREVIEW_PER_COMPANY) last.items.push(p);
          } else {
            grouped.push({ key: `${name}-${p.id}`, company: name, count: 1, items: [p] });
          }
        }
        setRuns(grouped.filter((r) => r.items.length > 0));
      } catch (e) {
        if (!dead) setErr(e instanceof Error ? e.message : "Could not load dispatch list");
      } finally {
        if (!dead) setLoading(false);
      }
    })();
    return () => {
      dead = true;
    };
  }, [company, q, end, nonce]);

  // single-company paginated view
  useEffect(() => {
    if (!company) return;
    let dead = false;
    setLoading(true);
    setErr("");
    setProducts([]);
    setPage(1);
    (async () => {
      try {
        const r = await endpoints.products({ flag: "top", company, limit: PAGE, page: 1, ...(q ? { q } : {}), ...(end ? { end } : {}) });
        if (dead) return;
        setProducts(r.products ?? []);
        setPages(r.pages ?? 1);
      } catch (e) {
        if (!dead) setErr(e instanceof Error ? e.message : "Could not load products");
      } finally {
        if (!dead) setLoading(false);
      }
    })();
    return () => {
      dead = true;
    };
  }, [company, q, end, nonce]);

  const loadMore = async () => {
    if (!company || more || loading || page >= pages) return;
    setMore(true);
    try {
      const r = await endpoints.products({ flag: "top", company, limit: PAGE, page: page + 1, ...(q ? { q } : {}), ...(end ? { end } : {}) });
      setProducts((cur) => [...cur, ...(r.products ?? [])]);
      setPage((p) => p + 1);
      setPages(r.pages ?? 1);
    } catch {
      /* keep what loaded */
    } finally {
      setMore(false);
    }
  };

  /** picking a company resets the end-level filter (new scope → new categories) */
  const pickCompany = (name: string) => {
    setCompany(name);
    setEnd("");
  };

  const refresh = async () => {
    setRefreshing(true);
    try {
      const r = await endpoints.companies();
      setCompanies(r.companies ?? []);
    } catch {
      /* keep the old chips */
    } finally {
      setRefreshing(false);
      setNonce((n) => n + 1); // re-fetch the product groups too
    }
  };

  const debouncedQ = useDebounced(qInput, 350);
  useEffect(() => {
    setQ(debouncedQ);
  }, [debouncedQ]);

  const open = (p: ApiProduct) => navigation.navigate("ProductDetail", { product: p });
  const grid = (items: ApiProduct[]) => (
    <View style={st.grid}>
      {items.map((p) => (
        <View key={p.id} style={st.cell}>
          <ProductCard p={p} onOpen={() => open(p)} />
        </View>
      ))}
    </View>
  );

  /* ── single company mode: paginated 2-column grid ── */
  if (company) {
    return (
      <View style={{ flex: 1, backgroundColor: C.bg }}>
        <View style={st.top}>
          <SearchBox q={qInput} setQ={setQInput} />
          <ChipRow companies={companies} company={company} onPick={pickCompany} />
          {ends.length > 0 && <EndChipRow ends={ends} end={end} onPick={setEnd} />}
        </View>
        <ErrorNote msg={err} />
        {loading ? (
          <ActivityIndicator color={C.amber} style={{ marginTop: 40 }} />
        ) : (
          <FlatList
            data={products}
            numColumns={2}
            keyExtractor={(p) => p.id}
            contentContainerStyle={{ padding: Spacing.l - 5, paddingBottom: Spacing.xl * 2 }}
            renderItem={({ item }) => (
              <View style={st.cell}>
                <ProductCard p={item} onOpen={() => open(item)} />
              </View>
            )}
            onEndReachedThreshold={0.4}
            onEndReached={loadMore}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
            ListHeaderComponent={
              <View style={st.sectionHead}>
                <Text style={st.sectionName}>{company}</Text>
                <Text style={st.sectionCount}>dispatch-ready</Text>
              </View>
            }
            ListFooterComponent={
              more ? <Text style={st.foot}>Loading more…</Text> : products.length === 0 && !err ? <Text style={st.foot}>Nothing ready to dispatch for this company.</Text> : undefined
            }
          />
        )}
      </View>
    );
  }

  /* ── all companies: company-wise sections ── */
  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <View style={st.top}>
        <SearchBox q={qInput} setQ={setQInput} />
        <ChipRow companies={companies} company={company} onPick={pickCompany} />
        {ends.length > 0 && <EndChipRow ends={ends} end={end} onPick={setEnd} />}
      </View>
      <ErrorNote msg={err} />
      {loading ? (
        <View style={st.skeletonWrap}>
          {[0, 1, 2].map((i) => (
            <View key={i} style={{ marginBottom: 18 }}>
              <View style={st.skeletonHead} />
              <View style={st.skeletonGrid}>
                {[0, 1, 2, 3].map((k) => (
                  <View key={k} style={st.skeletonCard} />
                ))}
              </View>
            </View>
          ))}
        </View>
      ) : runs.length === 0 && !err ? (
        <View style={st.empty}>
          <Text style={st.emptyTitle}>Nothing queued for dispatch right now</Text>
          <Text style={st.emptySub}>Check back soon — fresh stock is added daily.</Text>
        </View>
      ) : (
        <SectionList
          sections={runs.map(
            (r): DispatchSection => ({ company: r.company, count: r.count, data: [{ items: r.items, runKey: r.key }] }),
          )}
          keyExtractor={(row) => row.runKey}
          stickySectionHeadersEnabled={false}
          contentContainerStyle={{ padding: Spacing.l - 5, paddingBottom: Spacing.xl * 2 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
          renderSectionHeader={({ section }) => (
            <View style={st.sectionHead}>
              <View style={st.sectionBadge}>
                <Text style={st.sectionBadgeText}>{section.company.slice(0, 2).toUpperCase()}</Text>
              </View>
              <Text style={st.sectionName} numberOfLines={1}>{section.company}</Text>
              <View style={st.sectionPill}>
                <Text style={st.sectionPillText}>{section.count}</Text>
              </View>
              <View style={{ flex: 1, height: 1, backgroundColor: "#E5E7EB" }} />
            </View>
          )}
          renderSectionFooter={({ section }) =>
            section.count > (section.data[0]?.items.length ?? 0) ? (
              <Pressable style={st.viewAll} onPress={() => setCompany(section.company)}>
                <Text style={st.viewAllText}>View all {section.count} products →</Text>
              </Pressable>
            ) : null
          }
          renderItem={({ item }) => grid(item.items)}
          ListFooterComponent={
            runs.length > 0 && companies.length > 0 ? (
              <Text style={st.footTip}>Tip — use the company chips above to browse one brand at a time.</Text>
            ) : undefined
          }
        />
      )}
    </View>
  );
}

/* ── shared bits ─────────────────────────────────────────────────────────── */

function SearchBox({ q, setQ }: { q: string; setQ: (s: string) => void }) {
  return (
    <TextInput
      value={q}
      onChangeText={setQ}
      placeholder="Search in ready to dispatch…"
      placeholderTextColor="#9CA3AF"
      style={st.search}
    />
  );
}

function ChipRow({
  companies,
  company,
  onPick,
}: {
  companies: Company[];
  company: string;
  onPick: (name: string) => void;
}) {
  return (
    <View style={{ marginHorizontal: -Spacing.l }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: Spacing.l, paddingVertical: 2 }}>
        <Pressable style={[st.chip, !company && st.chipOn]} onPress={() => onPick("")}>
          <Text style={[st.chipText, !company && st.chipTextOn]}>All</Text>
        </Pressable>
        {companies.map((c) => (
          <Pressable key={c.name} style={[st.chip, company === c.name && st.chipOn]} onPress={() => onPick(c.name)}>
            {c.logo ? (
              <Image source={{ uri: cdn(c.logo, 60) }} style={st.chipLogo} />
            ) : null}
            <Text style={[st.chipText, company === c.name && st.chipTextOn]} numberOfLines={1}>
              {c.name}
            </Text>
            <Text style={[st.chipCount, company === c.name && st.chipTextOn]}>{c.count}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

/** END-LEVEL CATEGORY chips — the leaf categories of the current scope;
 *  selecting one narrows the list server-side (products API ?end=<id>). */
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
    <View style={{ marginHorizontal: -Spacing.l }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: Spacing.l, paddingVertical: 2 }}>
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

/** tiny debounce hook — fires 350 ms after typing stops */
function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

const st = StyleSheet.create({
  top: { paddingHorizontal: Spacing.l, paddingTop: Spacing.s, gap: 8 },
  search: { backgroundColor: C.white, borderWidth: 1, borderColor: C.lightGray, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, fontSize: 14.5, color: C.ink },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: C.lightGray,
    backgroundColor: C.white,
    paddingHorizontal: 12,
    paddingVertical: 7,
    marginRight: 8,
  },
  chipOn: { backgroundColor: C.ink, borderColor: C.ink },
  chipLogo: { width: 18, height: 18, borderRadius: 4 },
  chipText: { fontSize: 12, fontWeight: "800", color: "#374151", maxWidth: 140 },
  chipTextOn: { color: C.yellow },
  chipCount: { fontSize: 10, fontWeight: "800", color: "#9CA3AF" },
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
  grid: { flexDirection: "row", flexWrap: "wrap", marginHorizontal: -5 },
  cell: { width: "50%", padding: 5 },
  sectionHead: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 8, marginTop: 6 },
  sectionBadge: { width: 22, height: 22, borderRadius: 5, backgroundColor: "#000", alignItems: "center", justifyContent: "center" },
  sectionBadgeText: { fontSize: 9, fontWeight: "900", color: C.yellow },
  sectionName: { fontSize: 12.5, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.5, color: "#374151", flexShrink: 1 },
  sectionCount: { fontSize: 11, color: "#9CA3AF", fontWeight: "700" },
  sectionPill: { backgroundColor: "#F3F4F6", borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  sectionPillText: { fontSize: 10, fontWeight: "800", color: "#6B7280" },
  viewAll: { alignSelf: "flex-start", marginTop: 6, marginBottom: 14, borderRadius: 999, borderWidth: 1, borderColor: C.lightGray, backgroundColor: C.white, paddingHorizontal: 14, paddingVertical: 8 },
  viewAllText: { fontSize: 12, fontWeight: "800", color: C.ink },
  footTip: { textAlign: "center", color: "#9CA3AF", fontSize: 11.5, paddingTop: 4 },
  foot: { textAlign: "center", color: C.gray, padding: Spacing.l, fontSize: 13 },
  empty: { alignItems: "center", paddingVertical: 60, paddingHorizontal: Spacing.xl },
  emptyTitle: { fontSize: 14, fontWeight: "800", color: "#374151", textAlign: "center" },
  emptySub: { fontSize: 12, color: "#9CA3AF", marginTop: 4, textAlign: "center" },
  skeletonWrap: { padding: Spacing.l },
  skeletonHead: { width: 160, height: 16, borderRadius: 8, backgroundColor: "#F3F4F6", marginBottom: 10 },
  skeletonGrid: { flexDirection: "row", flexWrap: "wrap", marginHorizontal: -5 },
  skeletonCard: { width: "50%", aspectRatio: 0.82, padding: 5, borderRadius: 12, backgroundColor: "#F3F4F6" },
});
