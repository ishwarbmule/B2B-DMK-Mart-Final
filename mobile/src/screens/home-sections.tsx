/**
 * Home sections — a NATIVE 1:1 mirror of the website homepage
 * (src/components/dmk/home-view.tsx). Every section the web renders, in the
 * same order, styled the same, and driven by the SAME admin panel data:
 *
 *   • Section order / visibility / titles / colours / sizes / alignment
 *     → Admin → Website Management → Homepage Editor  (settings.home_sections)
 *   • Hero slides        → Admin → Manage Sliders
 *   • Offer banner       → Admin → Offers & Campaigns (auto show/hide)
 *   • Coupon ticker      → Admin → Coupons (show-on-home)
 *   • Sponsored ads      → Admin → Brand Ads
 *   • Categories/brands  → Admin catalog
 *   • Products           → /api/products with this buyer's warehouse + rate rules
 *
 * Section texts honour /api/site-content (LiveText) overrides, exactly like
 * the website's <LiveText> component. No webview anywhere — pure RN.
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
  Image,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useApp } from "../store/app";
import { endpoints } from "../lib/api";
import type {
  AdNode,
  ApiProduct,
  Brand,
  Catalog,
  CouponNode,
  OfferNode,
  Slider,
  TopCategory,
} from "../lib/api";
import { C, Spacing } from "../components/ui";
import { ProductCard } from "../components/ProductCard";
import { deliveryUnitPrice, discountPct, formatINR, piecePriceOf } from "../lib/pricing";
import { cdn } from "../lib/img";

export type Nav = { navigate: (s: string, p?: unknown) => void };
export type OpenList = (params: Record<string, unknown>, title: string) => void;
export type TextFn = (key: string, fallback: string) => string;

export type SectionCfg = {
  id: string;
  visible: boolean;
  title?: string;
  sub?: string;
  color?: string;
  size?: "S" | "M" | "L";
  align?: "left" | "center" | "right";
};

/** Same section list + order as the web HOME_SECTIONS (homepage editor). */
export const HOME_SECTION_IDS = [
  "offerHero",
  "brandStrip",
  "categoryGrid",
  "dealsRail",
  "tabbedShowcase",
  "adsStrip",
  "allProducts",
  "deptCards",
  "trustStrip",
  "howItWorks",
] as const;

/** Identical parsing to the website's parseSections() — unknown/missing
 *  sections slot in at the same places, broken JSON falls back to all-on. */
export function parseSections(raw: string | undefined): SectionCfg[] {
  const mk = (id: string): SectionCfg => ({ id, visible: true });
  if (!raw) return HOME_SECTION_IDS.map(mk);
  try {
    const arr = JSON.parse(raw) as SectionCfg[];
    if (!Array.isArray(arr)) throw new Error("bad");
    const known = arr.filter((s) => (HOME_SECTION_IDS as readonly string[]).includes(s.id));
    for (const id of HOME_SECTION_IDS) {
      if (!known.some((s) => s.id === id)) {
        const adsIdx = known.findIndex((s) => s.id === "adsStrip");
        if (id === "allProducts" && adsIdx >= 0) known.splice(adsIdx + 1, 0, { id, visible: true });
        else known.push(mk(id));
      }
    }
    return known;
  } catch {
    return HOME_SECTION_IDS.map(mk);
  }
}

/** LiveText resolver — admin override → bundled default → code fallback. */
export function makeTextFn(
  overrides: Record<string, string> | undefined,
  defaults: Record<string, string> | undefined,
): TextFn {
  return (key: string, fallback: string) =>
    (overrides && overrides[key]) || (defaults && defaults[key]) || fallback;
}

/* ── shared styling helpers (same responsive rules as the web secSize/secColor) ── */
const secFont = (s?: string) => (s === "S" ? 15 : s === "L" ? 20 : 17.5);
const secColorOf = (c?: string, fallback = C.ink) => c || fallback;

/** Admin px → mobile padding (web offerMobPad): admin mobile value wins, else 40% of desktop clamped 14–24. */
const mobPad = (deskPx: number, adminM?: number) =>
  (adminM ?? 0) > 0 ? Math.max(8, adminM as number) : Math.max(14, Math.min(24, Math.round(deskPx * 0.4)));

const ZONES: Record<string, { justifyContent: "flex-start" | "center" | "flex-end"; alignItems: "flex-start" | "center" | "flex-end" }> = {
  "TOP-LEFT": { justifyContent: "flex-start", alignItems: "flex-start" },
  "TOP-RIGHT": { justifyContent: "flex-start", alignItems: "flex-end" },
  CENTER: { justifyContent: "center", alignItems: "center" },
  "BOTTOM-LEFT": { justifyContent: "flex-end", alignItems: "flex-start" },
  "BOTTOM-RIGHT": { justifyContent: "flex-end", alignItems: "flex-end" },
};

/** Map a web buttonUrl ("/catalog?flag=deal", "/brands", "/brand/x", https…) to the app. */
function openRoute(url: string, openList: OpenList, nav: Nav) {
  if (!url || url.startsWith("#")) return;
  if (/^https?:\/\//i.test(url)) {
    Linking.openURL(url).catch(() => {});
    return;
  }
  const [path, query] = url.split("?");
  const qs: Record<string, string> = {};
  for (const kv of (query || "").split("&")) {
    const [k, v] = kv.split("=");
    if (k) qs[k] = decodeURIComponent(v || "");
  }
  if (path === "/brands") nav.navigate("Companies");
  else if (path.startsWith("/brand/")) openList({ brand: path.replace("/brand/", "") }, "Brand");
  else openList(qs, "All products");
}

/* ─────────────── generic marquee (infinite left drift, two identical halves) ─────────────── */
function Marquee({
  copy,
  bg,
  duration = 14000,
  style,
}: {
  copy: React.ReactNode;
  bg: string;
  duration?: number;
  style?: { paddingVertical?: number };
}) {
  const x = useRef(new Animated.Value(0)).current;
  const [halfW, setHalfW] = useState(0);
  useEffect(() => {
    if (!halfW) return;
    const loop = Animated.loop(
      Animated.timing(x, { toValue: -halfW, duration: Math.max(6000, halfW * 0.022), easing: Easing.linear, useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [halfW, x]);
  return (
    <View style={{ backgroundColor: bg, overflow: "hidden", paddingVertical: style?.paddingVertical ?? 10 }}>
      <Animated.View style={{ flexDirection: "row", width: "auto", transform: [{ translateX: x }] }}>
        {[0, 1].map((h) => (
          <View key={h} style={{ flexDirection: "row" }} onLayout={h === 0 ? (e) => setHalfW(e.nativeEvent.layout.width) : undefined}>
            {[0, 1, 2].map((r) => (
              <React.Fragment key={r}>{copy}</React.Fragment>
            ))}
          </View>
        ))}
      </Animated.View>
    </View>
  );
}

/* ─────────────── section header (title / sub / colour / size / align from the editor) ─────────────── */
function SectionHeader({
  cfg,
  icon,
  title,
  sub,
  right,
  onRight,
}: {
  cfg?: SectionCfg;
  icon: string;
  title: string;
  sub?: string;
  right?: string;
  onRight?: () => void;
}) {
  const size = secFont(cfg?.size);
  const color = secColorOf(cfg?.color);
  const center = cfg?.align === "center";
  return (
    <View style={{ marginBottom: 12, alignItems: center ? "center" : "stretch" }}>
      <View style={{ flexDirection: "row", alignItems: center ? "center" : "flex-end", justifyContent: center ? "center" : "space-between" }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={{ fontSize: 18 }}>{icon}</Text>
          <Text style={{ fontSize: size, fontWeight: "900", color }}>{title}</Text>
        </View>
        {!center && right ? (
          <Pressable onPress={onRight}>
            <Text style={{ fontSize: 12, fontWeight: "800", color: C.amber }}>{right}</Text>
          </Pressable>
        ) : null}
      </View>
      {sub ? <Text style={[{ fontSize: 11, color: C.gray, marginTop: 2 }, center && { textAlign: "center" }]}>{sub}</Text> : null}
      {center && right ? (
        <Pressable onPress={onRight}>
          <Text style={{ fontSize: 12, fontWeight: "800", color: C.amber, marginTop: 4 }}>{right}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/* ─────────────── 0 · Offer banner + sale marquee (Admin → Offers & Campaigns) ─────────────── */
export function OfferBlock({ offer, t, openList, nav }: { offer: OfferNode; t: TextFn; openList: OpenList; nav: Nav }) {
  const pad = {
    t: mobPad(offer.padTop ?? 50, offer.padTopM),
    r: mobPad(offer.padRight ?? 50, offer.padRightM),
    b: mobPad(offer.padBottom ?? 50, offer.padBottomM),
    l: mobPad(offer.padLeft ?? 50, offer.padLeftM),
  };
  const zone = ZONES[offer.contentPosition || "TOP-LEFT"] ?? ZONES["TOP-LEFT"];
  const marqueeBits = useMemo(() => {
    const arr = [offer.headline, offer.subText];
    if ((offer.discountValue ?? 0) > 0)
      arr.push(offer.discountType === "AMOUNT" ? `Flat ₹${offer.discountValue} OFF` : `Flat ${offer.discountValue}% OFF`);
    if ((offer.minOrder ?? 0) > 0) arr.push(`On orders above ${formatINR(offer.minOrder ?? 0)}`);
    arr.push(offer.ctaText || "Shop Now");
    return arr.filter(Boolean) as string[];
  }, [offer]);
  const mFont = (offer.marqueeSizeM ?? 0) > 0 ? (offer.marqueeSizeM as number) : (offer.marqueeSize ?? 0) > 0 ? Math.round((offer.marqueeSize as number) * 0.55) : 12;

  return (
    <View>
      <View style={{ backgroundColor: offer.bgColor || "#000", width: "100%", aspectRatio: 16 / 9, maxHeight: 560 }}>
        {offer.bannerImage ? <Image source={{ uri: offer.bannerImage }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
        <View style={{ position: "absolute", top: pad.t, right: pad.r, bottom: pad.b, left: pad.l, justifyContent: zone.justifyContent, alignItems: zone.alignItems, gap: 5 }}>
          <Text style={{ fontSize: offer.kickerSizeM || 10, fontWeight: "800", textTransform: "uppercase", letterSpacing: 2, color: offer.kickerColor || offer.textColor }}>
            ✨ {t("home.offer.kicker", "Limited Period Campaign")}
          </Text>
          <Text style={{ fontSize: offer.headlineSizeM || 24, fontWeight: "900", lineHeight: (offer.headlineSizeM || 24) * 1.06, color: offer.headlineColor || offer.textColor }}>
            {offer.headline}
          </Text>
          {offer.subText ? (
            <Text style={{ fontSize: offer.subSizeM || 11, fontWeight: "700", color: offer.subColor || offer.textColor }}>{offer.subText}</Text>
          ) : null}
          {offer.ctaText ? (
            <Pressable
              onPress={() => (offer.ctaUrl ? openRoute(offer.ctaUrl, openList, nav) : openList({}, "All products"))}
              style={{ backgroundColor: offer.buttonBg || C.yellow, borderRadius: 10, paddingHorizontal: 18, paddingVertical: 9, marginTop: 4 }}
            >
              <Text style={{ color: offer.buttonTextColor || "#000", fontWeight: "900", fontSize: offer.buttonSizeM || 12 }}>{offer.ctaText}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
      <Marquee
        bg={offer.marqueeBg || C.yellow}
        duration={16000}
        copy={marqueeBits.map((b, i) => (
          <Text key={i} style={{ color: offer.marqueeTextColor || "#000", fontWeight: "900", textTransform: "uppercase", fontSize: mFont, paddingHorizontal: 12 }}>
            ✨ {b}
          </Text>
        ))}
      />
    </View>
  );
}

/* ─────────────── 1 · offerHero — hero slider (Admin → Manage Sliders) ─────────────── */
export function HeroSliderSection({ catalog, openList, nav }: { catalog: Catalog; openList: OpenList; nav: Nav }) {
  const sliders = catalog.sliders ?? [];
  const [idx, setIdx] = useState(0);
  const n = sliders.length;
  useEffect(() => {
    if (n <= 1) return;
    const t = setInterval(() => setIdx((i) => (i + 1) % n), 6000);
    return () => clearInterval(t);
  }, [n]);
  if (!n) return null;
  const s: Slider = sliders[idx % n];
  const dark = (s.textColor ?? "DARK") !== "LIGHT";
  const ink = dark ? "#111827" : "#FFFFFF";
  const inkSoft = dark ? "#374151" : "#F3F4F6";
  const zone = ZONES[s.mobilePosition || s.position || "TOP-LEFT"] ?? ZONES["TOP-LEFT"];
  const pad = {
    t: Math.max(14, Math.min(24, Math.round((s.padTop ?? 50) * 0.4))),
    r: Math.max(14, Math.min(24, Math.round((s.padRight ?? 50) * 0.4))),
    b: Math.max(14, Math.min(24, Math.round((s.padBottom ?? 50) * 0.4))),
    l: Math.max(14, Math.min(24, Math.round((s.padLeft ?? 50) * 0.4))),
  };
  const chips = (s.chips ?? "").split(",").map((c) => c.trim()).filter(Boolean);
  const heroImg = cdn(s.mobileImage || s.image, 800);
  return (
    <View>
      <View style={{ borderRadius: 16, overflow: "hidden", backgroundColor: "#FFF6E0", height: 340 }}>
        {heroImg ? (
          <Image source={{ uri: heroImg }} style={StyleSheet.absoluteFill} resizeMode="cover" />
        ) : (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: "#FBE8B4" }]} />
        )}
        <View style={{ position: "absolute", top: pad.t, right: pad.r, bottom: pad.b, left: pad.l, justifyContent: zone.justifyContent, alignItems: zone.alignItems, gap: 6 }}>
          {s.kicker ? (
            <Text style={{ fontSize: 10, fontWeight: "800", textTransform: "uppercase", letterSpacing: 2, color: dark ? "#CA8A04" : C.yellow }}>{s.kicker}</Text>
          ) : null}
          <Text style={{ fontSize: 24, fontWeight: "900", lineHeight: 27, color: ink }}>{s.heading}</Text>
          {s.highlight ? <Text style={{ fontSize: 20, fontWeight: "900", color: dark ? "#CA8A04" : C.yellow }}>{s.highlight}</Text> : null}
          {s.content ? <Text style={{ fontSize: 11.5, fontWeight: "600", color: inkSoft, maxWidth: 260 }}>{s.content}</Text> : null}
          {chips.length > 0 ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 2 }}>
              {chips.slice(0, 4).map((c) => (
                <View key={c} style={{ borderRadius: 999, borderWidth: 1, borderColor: dark ? "#D1D5DB" : "#6B7280", paddingHorizontal: 10, paddingVertical: 3 }}>
                  <Text style={{ fontSize: 10, fontWeight: "800", color: ink }}>{c}</Text>
                </View>
              ))}
            </View>
          ) : null}
          {s.buttonText ? (
            <Pressable
              onPress={() => (s.buttonUrl && !s.buttonUrl.startsWith("#") ? openRoute(s.buttonUrl, openList, nav) : openList({ flag: "top", flagAll: 1 }, "Ready to Dispatch"))}
              style={{ backgroundColor: s.buttonBg || "#000", borderRadius: 12, paddingHorizontal: 20, paddingVertical: 10, marginTop: 4 }}
            >
              <Text style={{ color: s.buttonTextColor || C.yellow, fontWeight: "800", fontSize: 12 }}>{s.buttonText} →</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
      {n > 1 ? (
        <View style={{ flexDirection: "row", justifyContent: "center", gap: 6, marginTop: 8 }}>
          {sliders.map((_, i) => (
            <View key={i} style={{ width: i === idx % n ? 16 : 6, height: 6, borderRadius: 3, backgroundColor: i === idx % n ? C.ink : "#D1D5DB" }} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

/* ─────────────── 2 · brandStrip — Shop by Brand ─────────────── */
export function BrandStripSection({
  catalog,
  cfg,
  t,
  openList,
  nav,
}: {
  catalog: Catalog;
  cfg: SectionCfg;
  t: TextFn;
  openList: OpenList;
  nav: Nav;
}) {
  const brands = (catalog.brands ?? []).slice(0, 16);
  if (!brands.length) return null;
  return (
    <View>
      <SectionHeader
        cfg={cfg}
        icon="🏭"
        title={cfg.title || t("home.sec.brandStrip.title", "Shop by Brand")}
        right="View all brands →"
        onRight={() => nav.navigate("Companies")}
      />
      <View style={sh.brandGrid}>
        {brands.map((b: Brand) => (
          <Pressable key={b.id} style={sh.brandCard} onPress={() => openList({ brand: b.slug }, b.name)}>
            <View style={{ height: 56, width: 56, alignItems: "center", justifyContent: "center" }}>
              {cdn(b.logo, 120) ? (
                <Image source={{ uri: cdn(b.logo, 120) }} style={{ width: 56, height: 56 }} resizeMode="contain" />
              ) : (
                <Text style={{ fontSize: 18, fontWeight: "900", color: "#D1D5DB" }}>{b.name.slice(0, 2).toUpperCase()}</Text>
              )}
            </View>
            <Text style={{ fontSize: 11, fontWeight: "800", color: "#1F2937", marginTop: 8 }} numberOfLines={1}>
              {b.name}
            </Text>
            <Text style={{ fontSize: 10, color: "#9CA3AF" }}>{b._count?.products ?? 0} SKUs</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/* ─────────────── 3 · categoryGrid — Shop by Category ─────────────── */
export function CategoryGridSection({
  catalog,
  cfg,
  t,
  openList,
}: {
  catalog: Catalog;
  cfg: SectionCfg;
  t: TextFn;
  openList: OpenList;
}) {
  const tops = (catalog.tops ?? []).filter((x) => (x.productCount ?? 0) > 0);
  if (!tops.length) return null;
  return (
    <View>
      <SectionHeader
        cfg={cfg}
        icon="🧺"
        title={cfg.title || t("home.sec.categoryGrid.title", "Shop by Category")}
        sub={cfg.sub || t("home.sec.categoryGrid.sub", "All wholesale departments in one row — tap to browse")}
        right="Browse all products →"
        onRight={() => openList({}, "All products")}
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} snapToInterval={116} decelerationRate="fast" style={{ marginHorizontal: -Spacing.xl, paddingHorizontal: Spacing.xl }}>
        {tops.map((x: TopCategory) => (
          <Pressable key={x.id} style={{ width: 104, marginRight: 12 }} onPress={() => openList({ top: x.id }, x.name)}>
            <View style={{ width: 104, height: 104, borderRadius: 16, borderWidth: 1, borderColor: C.lightGray, backgroundColor: "#fff", overflow: "hidden" }}>
              {cdn(x.image, 220) ? (
                <Image source={{ uri: cdn(x.image, 220) }} style={{ width: 104, height: 104 }} resizeMode="cover" />
              ) : (
                <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "#FFF6E0" }}>
                  <Text style={{ fontSize: 34 }}>{x.emoji}</Text>
                </View>
              )}
              <View style={{ position: "absolute", right: 6, top: 6, backgroundColor: "rgba(0,0,0,0.6)", borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1 }}>
                <Text style={{ fontSize: 8, fontWeight: "800", color: C.yellow }}>{x.productCount ?? 0}</Text>
              </View>
            </View>
            <Text style={{ fontSize: 11, fontWeight: "800", color: "#111827", textAlign: "center", marginTop: 6 }} numberOfLines={1}>
              {x.name}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

/* ─────────────── deals mini card (web ProductCardMini) ─────────────── */
function DealMiniCard({ p, onOpen }: { p: ApiProduct; onOpen: () => void }) {
  const { addToCart, customer } = useApp();
  const tier = customer?.tier || "tier2";
  const [added, setAdded] = useState(false);
  const pickupOff = !!p.pickupHidden;
  const deliveryOff = !!p.deliveryHidden;
  const bothHidden = pickupOff && deliveryOff;
  const dealActive = p.isDeal && (p.dealPrice ?? 0) > 0;
  const headline = bothHidden ? 0 : deliveryOff ? (dealActive ? (p.dealPrice as number) : piecePriceOf(p, tier)) : deliveryUnitPrice(p, tier, "SINGLE");
  const mrp = p.locPrice?.mrp ?? p.mrp;
  const disc = bothHidden ? 0 : discountPct(mrp, headline);
  const add = () => {
    if (bothHidden) return;
    addToCart(p, "SINGLE", 1);
    setAdded(true);
    setTimeout(() => setAdded(false), 1200);
  };
  const img = cdn(p.image, 400);
  return (
    <Pressable style={sh.mini} onPress={onOpen}>
      <View>
        {img ? <Image source={{ uri: img }} style={sh.miniImg} /> : <View style={[sh.miniImg, { backgroundColor: "#F9FAFB" }]} />}
        {p.inStock ? <View style={{ position: "absolute", right: 8, top: 8, width: 8, height: 8, borderRadius: 4, backgroundColor: "#22C55E", borderWidth: 1.5, borderColor: "#fff" }} /> : null}
        {disc > 0 ? (
          <View style={{ position: "absolute", left: 8, top: 8, backgroundColor: "#EF4444", borderRadius: 999, paddingHorizontal: 7, paddingVertical: 2 }}>
            <Text style={{ fontSize: 10, fontWeight: "800", color: "#fff" }}>{disc}% OFF</Text>
          </View>
        ) : null}
      </View>
      <View style={{ padding: 10, gap: 2, flex: 1 }}>
        <Text style={{ fontSize: 10, fontWeight: "700", textTransform: "uppercase", color: "#CA8A04" }} numberOfLines={1}>
          {p.company || p.brand?.name || ""}
        </Text>
        <Text style={{ fontSize: 12, fontWeight: "600", color: C.ink, lineHeight: 15 }} numberOfLines={2}>
          {p.name}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: "auto", paddingTop: 6 }}>
          <View style={{ flexDirection: "row", alignItems: "baseline", gap: 4 }}>
            {!bothHidden ? (
              <>
                <Text style={{ fontSize: 16, fontWeight: "800", color: "#111827" }}>{formatINR(headline)}</Text>
                {mrp > headline ? <Text style={{ fontSize: 11, color: "#9CA3AF", textDecorationLine: "line-through" }}>{formatINR(mrp)}</Text> : null}
              </>
            ) : (
              <Text style={{ fontSize: 11, fontWeight: "800", color: "#374151" }}>Prices on request</Text>
            )}
          </View>
          <Pressable onPress={add} style={[sh.miniAdd, bothHidden && { backgroundColor: "#D1D5DB" }]}>
            <Text style={{ fontSize: 10, fontWeight: "800", textTransform: "uppercase", color: bothHidden ? "#4B5563" : C.yellow }}>
              {bothHidden ? "Call" : added ? "✓" : "Add"}
            </Text>
          </Pressable>
        </View>
      </View>
    </Pressable>
  );
}

/* ─────────────── 4 · dealsRail — Deals of the Day + coupon ticker ─────────────── */
export function DealsRailSection({
  cfg,
  t,
  openList,
  nav,
  coupons,
}: {
  cfg: SectionCfg;
  t: TextFn;
  openList: OpenList;
  nav: Nav;
  coupons: CouponNode[];
}) {
  const [deals, setDeals] = useState<ApiProduct[]>([]);
  useEffect(() => {
    let dead = false;
    endpoints
      .products({ flag: "deal", limit: 12 })
      .then((d) => {
        if (!dead) setDeals(d.products ?? []);
      })
      .catch(() => {});
    return () => {
      dead = true;
    };
  }, []);
  if (!deals.length) return null;
  const ordered = [...deals].sort((a, b) => (a.company || a.brand?.name || "").localeCompare(b.company || b.brand?.name || ""));
  return (
    <View>
      <View style={{ backgroundColor: "#DC2626", borderRadius: 16, padding: 16 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <View style={{ backgroundColor: "#fff", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5 }}>
              <Text style={{ fontSize: 16, fontWeight: "900", color: "#DC2626" }}>DEALS</Text>
            </View>
            <View>
              <Text style={{ fontSize: secFont(cfg?.size), fontWeight: "900", color: secColorOf(cfg?.color, "#fff") }}>
                {cfg.title || t("home.sec.deals.title", "Deals of the Day")}
              </Text>
              <Text style={{ fontSize: 11, color: "#FEE2E2" }}>{cfg.sub || t("home.sec.deals.sub", "Extra margin on today's picks — while stocks last")}</Text>
            </View>
          </View>
          <Pressable onPress={() => openList({ flag: "deal" }, "Deals of the Day")} style={{ backgroundColor: "rgba(0,0,0,0.3)", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7 }}>
            <Text style={{ fontSize: 12, fontWeight: "800", color: "#fff" }}>View All →</Text>
          </Pressable>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {ordered.map((p) => (
            <DealMiniCard key={p.id} p={p} onOpen={() => nav.navigate("ProductDetail", { product: p })} />
          ))}
        </ScrollView>
      </View>
      {coupons.length > 0 ? <CouponTicker coupons={coupons} /> : null}
    </View>
  );
}

/** Slim coupon ticker — codes are shown in dashed pills (tap to view full code). */
function CouponTicker({ coupons }: { coupons: CouponNode[] }) {
  const base = coupons.length <= 3 ? Array.from({ length: 6 }, (_, i) => coupons[i % coupons.length]) : [...coupons, ...coupons, ...coupons];
  return (
    <View style={{ marginTop: Spacing.l, borderRadius: 999, borderWidth: 1, borderColor: "#1F2937", backgroundColor: "#000", overflow: "hidden", paddingVertical: 8 }}>
      <Marquee
        bg="#000000"
        duration={16000}
        copy={base.map((c, i) => (
          <Pressable
            key={`${c.id}-${i}`}
            onPress={() => Alert.alert("Coupon code", `${c.code}\n\n${c.headline || "Apply this code in checkout"}`)}
            style={{ flexDirection: "row", alignItems: "center", gap: 6, marginHorizontal: 12 }}
          >
            <Text style={{ fontSize: 13 }}>🎟️</Text>
            <Text style={{ fontSize: 11, fontWeight: "800", color: "#fff" }}>{c.headline || "Coupon"}</Text>
            <View style={{ borderRadius: 6, borderWidth: 1, borderStyle: "dashed", borderColor: "rgba(250,204,21,0.7)", backgroundColor: "rgba(250,204,21,0.1)", paddingHorizontal: 8, paddingVertical: 2 }}>
              <Text style={{ fontSize: 11, fontWeight: "900", letterSpacing: 2, color: C.yellow }}>{c.code}</Text>
            </View>
          </Pressable>
        ))}
      />
    </View>
  );
}

/* ─────────────── 5 · tabbedShowcase — Ready to Dispatch / Brand Products ─────────────── */
type ShowcaseTab = "dispatch" | "brands";

function ReadyToDispatchGrid({ nav }: { nav: Nav }) {
  const [products, setProducts] = useState<ApiProduct[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let dead = false;
    (async () => {
      try {
        // HOMEPAGE PREVIEW — two pages max (48 products). The website loads every
        // dispatch SKU here, but a phone cannot mount 600 image cards in one
        // ScrollView without stuttering (and low-RAM devices get killed outright);
        // the Dispatch TAB carries the full company-wise list.
        const pages = 2;
        const batch = await Promise.all(
          Array.from({ length: pages }, (_, k) =>
            endpoints.products({ flag: "top", limit: 24, page: k + 1 }).catch(() => null),
          ),
        );
        if (dead) return;
        const seen = new Set<string>();
        const all: ApiProduct[] = [];
        for (const d of batch) {
          for (const p of d?.products ?? []) if (!seen.has(p.id)) (seen.add(p.id), all.push(p));
        }
        setProducts(all);
      } catch {
        /* keep whatever loaded */
      } finally {
        if (!dead) setLoading(false);
      }
    })();
    return () => {
      dead = true;
    };
  }, []);

  // brand clusters — identical rule to the website (consecutive company runs,
  // runs without a company kept LAST under the brand/store name)
  const clusters = useMemo(() => {
    const runs: { company: string; items: ApiProduct[]; fallback?: boolean }[] = [];
    for (const p of products) {
      const fallback = !p.company || !p.company.trim();
      const name = fallback ? p.brand?.name || "DMK Mart" : p.company.trim();
      const last = runs[runs.length - 1];
      if (last && last.company === name) last.items.push(p);
      else runs.push({ company: name, items: [p], fallback });
    }
    const ordered = [...runs.filter((r) => !r.fallback), ...runs.filter((r) => r.fallback)];
    // show the first four companies on the phone — enough to feel like the site,
    // light enough that the homepage scrolls at full speed while images load
    return ordered.slice(0, 4);
  }, [products]);

  if (loading)
    return (
      <View style={{ flexDirection: "row", flexWrap: "wrap", marginHorizontal: -4 }}>
        {Array.from({ length: 6 }).map((_, i) => (
          <View key={i} style={{ width: "50%", padding: 4 }}>
            <View style={{ aspectRatio: 1, borderRadius: 12, backgroundColor: "#F3F4F6" }} />
            <View style={{ height: 12, marginTop: 8, borderRadius: 6, backgroundColor: "#F3F4F6", width: "75%" }} />
          </View>
        ))}
        <View style={{ width: "100%", alignItems: "center", paddingVertical: 14 }}>
          <ActivityIndicator color={C.amber} />
        </View>
      </View>
    );
  if (!products.length)
    return (
      <View style={{ borderWidth: 1.5, borderStyle: "dashed", borderColor: C.lightGray, borderRadius: 12, paddingVertical: 40, alignItems: "center" }}>
        <Text style={{ fontSize: 13, fontWeight: "700", color: "#374151" }}>Nothing queued for dispatch right now</Text>
        <Text style={{ fontSize: 11, color: "#9CA3AF", marginTop: 4 }}>Check back soon — fresh stock is added daily.</Text>
      </View>
    );
  return (
    <View>
      {clusters.map((run) => (
        <View key={`${run.company}-${run.items[0]?.id}`} style={{ marginBottom: 18 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 8 }}>
            <View style={{ width: 20, height: 20, borderRadius: 5, backgroundColor: "#000", alignItems: "center", justifyContent: "center" }}>
              <Text style={{ fontSize: 9, fontWeight: "900", color: C.yellow }}>{run.company.slice(0, 2).toUpperCase()}</Text>
            </View>
            <Text style={{ fontSize: 12, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.5, color: "#374151" }}>{run.company}</Text>
            <View style={{ backgroundColor: "#F3F4F6", borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 }}>
              <Text style={{ fontSize: 10, fontWeight: "800", color: "#6B7280" }}>{run.items.length}</Text>
            </View>
            <View style={{ height: 1, flex: 1, backgroundColor: "#E5E7EB" }} />
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", marginHorizontal: -4 }}>
            {run.items.map((p) => (
              <View key={p.id} style={{ width: "50%", padding: 4 }}>
                <ProductCard p={p} onOpen={() => nav.navigate("ProductDetail", { product: p })} />
              </View>
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}

function BrandProductsGrid({ catalog, openList, nav }: { catalog: Catalog; openList: OpenList; nav: Nav }) {
  const brands = catalog.brands ?? [];
  return (
    <View>
      <View style={sh.brandGrid}>
        {brands.map((b: Brand) => (
          <Pressable key={b.id} style={sh.brandCard} onPress={() => openList({ brand: b.slug }, b.name)}>
            <View style={{ height: 64, width: 64, alignItems: "center", justifyContent: "center" }}>
              {cdn(b.logo, 120) ? (
                <Image source={{ uri: cdn(b.logo, 120) }} style={{ width: 64, height: 64 }} resizeMode="contain" />
              ) : (
                <Text style={{ fontSize: 20, fontWeight: "900", color: "#D1D5DB" }}>{b.name.slice(0, 2).toUpperCase()}</Text>
              )}
            </View>
            <Text style={{ fontSize: 11, fontWeight: "800", color: "#1F2937", marginTop: 8 }} numberOfLines={1}>
              {b.name}
            </Text>
            <Text style={{ fontSize: 10, color: "#9CA3AF" }}>{b._count?.products ?? 0} SKUs</Text>
          </Pressable>
        ))}
      </View>
      <Pressable onPress={() => nav.navigate("Companies")} style={{ alignItems: "center", marginTop: 18 }}>
        <Text style={{ fontSize: 12, fontWeight: "800", color: C.amber }}>View all brands →</Text>
      </Pressable>
    </View>
  );
}

export function TabbedShowcaseSection({ catalog, openList, nav }: { catalog: Catalog; openList: OpenList; nav: Nav }) {
  const [tab, setTab] = useState<ShowcaseTab>("dispatch");
  const tabs: { key: ShowcaseTab; icon: string; label: string }[] = [
    { key: "dispatch", icon: "🚚", label: "Ready to Dispatch" },
    { key: "brands", icon: "🏭", label: "Brand Products" },
  ];
  return (
    <View>
      <View style={{ flexDirection: "row", justifyContent: "center", gap: 12, marginBottom: 20 }}>
        {tabs.map((x) => {
          const active = tab === x.key;
          return (
            <Pressable
              key={x.key}
              onPress={() => setTab(x.key)}
              style={[
                sh.tabSquare,
                active
                  ? { backgroundColor: "#000", borderColor: C.yellow, borderWidth: 2, shadowColor: "#000", shadowOpacity: 0.2, shadowRadius: 8, elevation: 4 }
                  : { backgroundColor: "#fff", borderColor: "#E5E7EB", borderWidth: 1 },
              ]}
            >
              <Text style={{ fontSize: 26 }}>{x.icon}</Text>
              <Text style={{ fontSize: 10, fontWeight: "900", textTransform: "uppercase", textAlign: "center", color: active ? C.yellow : "#4B5563", letterSpacing: 0.4 }}>{x.label}</Text>
            </Pressable>
          );
        })}
      </View>
      <View style={{ alignItems: "flex-end", marginBottom: 10 }}>
        {tab === "dispatch" ? (
          <Pressable onPress={() => openList({ flag: "top", flagAll: 1 }, "Ready to Dispatch")}>
            <Text style={{ fontSize: 12, fontWeight: "800", color: C.amber }}>See all →</Text>
          </Pressable>
        ) : (
          <Text style={{ fontSize: 12, color: "#9CA3AF" }}>Tap a brand to open its storefront</Text>
        )}
      </View>
      {tab === "dispatch" ? <ReadyToDispatchGrid nav={nav} /> : <BrandProductsGrid catalog={catalog} openList={openList} nav={nav} />}
    </View>
  );
}

/* ─────────────── 6 · adsStrip — Sponsored Promotions ─────────────── */
export function AdsStripSection({
  catalog,
  cfg,
  t,
  openList,
}: {
  catalog: Catalog;
  cfg: SectionCfg;
  t: TextFn;
  openList: OpenList;
}) {
  const ads = ((catalog.ads ?? []) as AdNode[]).filter((a) => a.active).slice(0, 6);
  if (!ads.length) return null;
  const reps = Math.max(3, Math.ceil(8 / ads.length));
  const half: AdNode[] = Array.from({ length: reps }, () => ads).flat();
  return (
    <View>
      <SectionHeader cfg={cfg} icon="📣" title={cfg.title || t("home.sec.ads.title", "Sponsored Promotions")} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -Spacing.xl, paddingHorizontal: Spacing.xl }}>
        {half.map((a, i) => (
          <Pressable
            key={`${a.id}-${i}`}
            style={{ height: 176, width: 300, borderRadius: 12, borderWidth: 1, borderColor: "#E5E7EB", backgroundColor: "#F9FAFB", overflow: "hidden", marginRight: 12 }}
            onPress={() => (a.brand?.slug ? openList({ brand: a.brand.slug }, a.brand.name) : a.link && /^https?:/i.test(a.link) ? Linking.openURL(a.link).catch(() => {}) : undefined)}
          >
            {cdn(a.image, 600) ? (
              <Image source={{ uri: cdn(a.image, 600) }} style={{ width: 300, height: 176 }} resizeMode="cover" />
            ) : (
              <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "#FFF6E0", width: 300 }}>
                <Text style={{ fontSize: 24 }}>📣</Text>
                <Text style={{ fontSize: 12, fontWeight: "800", color: "#1F2937", textAlign: "center", paddingHorizontal: 12, marginTop: 4 }}>{a.title}</Text>
              </View>
            )}
            <View style={{ position: "absolute", left: 8, top: 8, backgroundColor: "rgba(0,0,0,0.7)", borderRadius: 4, paddingHorizontal: 6, paddingVertical: 2 }}>
              <Text style={{ fontSize: 9, fontWeight: "900", textTransform: "uppercase", color: C.yellow }}>Ad</Text>
            </View>
            <View style={{ position: "absolute", left: 0, right: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.55)", paddingHorizontal: 12, paddingVertical: 7 }}>
              <Text style={{ fontSize: 11, fontWeight: "800", color: "#fff" }} numberOfLines={1}>
                {a.brand?.name || a.title}
              </Text>
            </View>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

/* ─────────────── 7 · allProducts — filters + paginated grid ─────────────── */
export function AllProductsSection({
  catalog,
  cfg,
  t,
  nav,
  openList,
}: {
  catalog: Catalog;
  cfg: SectionCfg;
  t: TextFn;
  nav: Nav;
  openList: OpenList;
}) {
  const [top, setTop] = useState("");
  const [brand, setBrand] = useState("");
  const [items, setItems] = useState<ApiProduct[]>([]);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);

  useEffect(() => {
    let dead = false;
    setLoading(true);
    setPage(1);
    endpoints
      .products({ top, brand, limit: 12, page: 1 })
      .then((d) => {
        if (dead) return;
        setItems(d.products ?? []);
        setPages(d.pages ?? 1);
      })
      .catch(() => {})
      .finally(() => !dead && setLoading(false));
    return () => {
      dead = true;
    };
  }, [top, brand]);

  const loadMore = async () => {
    if (page >= pages || more) return;
    setMore(true);
    try {
      const d = await endpoints.products({ top, brand, limit: 12, page: page + 1 });
      setItems((cur) => [...cur, ...(d.products ?? [])]);
      setPage((p) => p + 1);
      setPages(d.pages ?? 1);
    } catch {
      /* ignore */
    } finally {
      setMore(false);
    }
  };

  return (
    <View>
      <SectionHeader
        cfg={cfg}
        icon="🔎"
        title={cfg.title || t("home.sec.allProducts.title", "All Products")}
        sub={cfg.sub || t("home.sec.allProducts.sub", "Complete wholesale range — filter by department, category, brand, price and sort")}
        right="More filters →"
        onRight={() => nav.navigate("Search", {})}
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -Spacing.xl, paddingHorizontal: Spacing.xl, marginBottom: 8 }}>
        {(catalog.tops ?? []).map((x) => (
          <Pressable
            key={x.id}
            onPress={() => setTop(top === x.id ? "" : x.id)}
            style={[sh.chip, top === x.id && { backgroundColor: "#000", borderColor: "#000" }]}
          >
            <Text style={[sh.chipText, top === x.id && { color: C.yellow }]}>{x.name}</Text>
          </Pressable>
        ))}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -Spacing.xl, paddingHorizontal: Spacing.xl, marginBottom: 12 }}>
        {(catalog.brands ?? []).slice(0, 14).map((b) => (
          <Pressable
            key={b.id}
            onPress={() => setBrand(brand === b.slug ? "" : b.slug)}
            style={[sh.chip, brand === b.slug && { backgroundColor: "#000", borderColor: "#000" }]}
          >
            <Text style={[sh.chipText, brand === b.slug && { color: C.yellow }]}>{b.name}</Text>
          </Pressable>
        ))}
      </ScrollView>
      {loading ? (
        <View style={{ paddingVertical: 40, alignItems: "center" }}>
          <ActivityIndicator color={C.amber} />
        </View>
      ) : items.length === 0 ? (
        <Text style={{ color: C.gray, textAlign: "center", paddingVertical: 24, fontSize: 13 }}>No products match this filter.</Text>
      ) : (
        <View style={{ flexDirection: "row", flexWrap: "wrap", marginHorizontal: -4 }}>
          {items.map((p) => (
            <View key={p.id} style={{ width: "50%", padding: 4 }}>
              <ProductCard p={p} onOpen={() => nav.navigate("ProductDetail", { product: p })} />
            </View>
          ))}
        </View>
      )}
      {page < pages ? (
        <Pressable onPress={loadMore} style={sh.loadMore}>
          <Text style={{ color: "#000", fontWeight: "900", fontSize: 13 }}>{more ? "Loading…" : "Load more products"}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/* ─────────────── 8 · deptCards — Wholesale Departments ─────────────── */
export function DeptCardsSection({
  catalog,
  cfg,
  t,
  openList,
}: {
  catalog: Catalog;
  cfg: SectionCfg;
  t: TextFn;
  openList: OpenList;
}) {
  const tops = catalog.tops ?? [];
  if (!tops.length) return null;
  return (
    <View>
      <SectionHeader cfg={cfg} icon="📦" title={cfg.title || t("home.sec.dept.title", "Wholesale Departments")} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
        {tops.map((x) => (
          <Pressable key={x.id} style={sh.dept} onPress={() => openList({ top: x.id }, x.name)}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <Text style={{ fontSize: 24 }}>{x.emoji}</Text>
              <Text style={{ fontSize: 16, color: "#D1D5DB" }}>›</Text>
            </View>
            <View style={{ marginTop: 14 }}>
              <Text style={{ fontSize: 13, fontWeight: "800", color: "#111827", lineHeight: 16 }}>{x.name}</Text>
              <Text style={{ fontSize: 11, color: "#9CA3AF", marginTop: 2 }}>
                {x.productCount ?? 0} SKUs · {(x.mids ?? []).length} sub-categories
              </Text>
            </View>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/* ─────────────── 9 · trustStrip — trust badges ─────────────── */
export function TrustStripSection({ t }: { t: TextFn }) {
  const items = [
    { icon: "⭐", tk: "home.trust.1.title", tt: "home.trust.1.text", dT: "4.8/5 B2B rating", dX: "from 480+ retail partners" },
    { icon: "🚚", tk: "home.trust.2.title", tt: "home.trust.2.text", dT: "48h dispatch", dX: "from Pune warehouse" },
    { icon: "🏷️", tk: "home.trust.3.title", tt: "home.trust.3.text", dT: "Tier pricing", dX: "retailer → distributor rates" },
    { icon: "📦", tk: "home.trust.4.title", tt: "home.trust.4.text", dT: "2,272 SKUs", dX: "across 9 departments" },
  ];
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
      {items.map((it) => (
        <View key={it.tk} style={sh.trust}>
          <Text style={{ fontSize: 26, color: "#EAB308" }}>{it.icon}</Text>
          <View style={{ flex: 1, marginLeft: 10 }}>
            <Text style={{ fontSize: 12, fontWeight: "900", color: "#111827" }}>{t(it.tk, it.dT)}</Text>
            <Text style={{ fontSize: 11, color: "#6B7280" }}>{t(it.tt, it.dX)}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

/* ─────────────── 10 · howItWorks — steps + call CTA ─────────────── */
export function HowItWorksSection({ cfg, t }: { cfg: SectionCfg; t: TextFn }) {
  const steps = [
    { icon: "🏭", tk: "home.hiw.step1.title", tt: "home.hiw.step1.text", dT: "Create B2B Account", dX: "Register as retailer, wholesaler or distributor — get your price tier after approval." },
    { icon: "📦", tk: "home.hiw.step2.title", tt: "home.hiw.step2.text", dT: "Order Pieces or Full Packs", dX: "Every product supports single pieces and sealed full packs with transparent pricing — pack rates when you pick up." },
    { icon: "🚚", tk: "home.hiw.step3.title", tt: "home.hiw.step3.text", dT: "OTP-verified Delivery", dX: "A 4-digit OTP is printed on your estimate — share it only when your order arrives." },
  ];
  return (
    <View style={{ backgroundColor: "#000", borderRadius: 16, padding: 22 }}>
      <Text style={{ fontSize: 20, fontWeight: "900", color: secColorOf(cfg?.color, "#FFFFFF"), textAlign: "center" }}>
        {cfg.title || t("home.hiw.title", "Built for Serious B2B Buyers")}
      </Text>
      <View style={{ gap: 14, marginTop: 22 }}>
        {steps.map((s, i) => (
          <View key={s.tk} style={{ borderRadius: 16, borderWidth: 1, borderColor: "#1F2937", backgroundColor: "#030712", padding: 16 }}>
            <View style={{ position: "absolute", top: -10, left: 18, backgroundColor: C.yellow, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 }}>
              <Text style={{ fontSize: 10, fontWeight: "900", color: "#000" }}>STEP {i + 1}</Text>
            </View>
            <Text style={{ fontSize: 22, color: C.yellow, marginTop: 6 }}>{s.icon}</Text>
            <Text style={{ fontSize: 13, fontWeight: "800", color: "#fff", marginTop: 8 }}>{t(s.tk, s.dT)}</Text>
            <Text style={{ fontSize: 11.5, color: "#9CA3AF", lineHeight: 16, marginTop: 4 }}>{t(s.tt, s.dX)}</Text>
          </View>
        ))}
      </View>
      <View style={{ backgroundColor: C.yellow, borderRadius: 16, padding: 18, marginTop: 22, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 15, fontWeight: "900", color: "#000" }}>{t("home.hiw.cta.title", "Need a custom quote for container loads?")}</Text>
          <Text style={{ fontSize: 11, color: "rgba(0,0,0,0.7)", marginTop: 2 }}>{t("home.hiw.cta.text", "Talk to our wholesale desk — slab pricing up to 16% off.")}</Text>
        </View>
        <Pressable
          onPress={() => Linking.openURL("tel:+919309575173").catch(() => {})}
          style={{ backgroundColor: "#000", borderRadius: 12, paddingHorizontal: 16, paddingVertical: 12 }}
        >
          <Text style={{ fontSize: 12, fontWeight: "800", color: C.yellow }}>📞 {t("home.hiw.cta.phone", "+91 93095 75173")}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const sh = StyleSheet.create({
  brandGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  brandCard: { width: "31%", flexGrow: 1, backgroundColor: "#fff", borderWidth: 1, borderColor: C.lightGray, borderRadius: 16, padding: 12, alignItems: "center" },
  mini: { width: 240, marginRight: 12, backgroundColor: "#fff", borderWidth: 1, borderColor: C.lightGray, borderRadius: 12, overflow: "hidden" },
  miniImg: { width: 240, height: 240, backgroundColor: "#F9FAFB" },
  miniAdd: { backgroundColor: "#000", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  tabSquare: { width: 96, height: 96, borderRadius: 16, alignItems: "center", justifyContent: "center", gap: 6 },
  chip: { borderRadius: 999, borderWidth: 1, borderColor: C.lightGray, backgroundColor: "#fff", paddingHorizontal: 14, paddingVertical: 8, marginRight: 8 },
  chipText: { fontSize: 12, fontWeight: "800", color: "#374151" },
  loadMore: { backgroundColor: C.yellow, borderRadius: 12, alignItems: "center", paddingVertical: 13, marginTop: 14 },
  dept: { width: "47.5%", flexGrow: 1, backgroundColor: "#fff", borderWidth: 1, borderColor: C.lightGray, borderRadius: 16, padding: 14 },
  trust: { width: "47.5%", flexGrow: 1, flexDirection: "row", alignItems: "center", backgroundColor: "#fff", borderWidth: 1, borderColor: C.lightGray, borderRadius: 16, padding: 14 },
});
