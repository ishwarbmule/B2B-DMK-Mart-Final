/**
 * Global app state — session (token + customer), chosen warehouse, catalog
 * cache and the cart. Everything persists to AsyncStorage so the buyer
 * reopens the app exactly where they left off.
 */
import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  api,
  endpoints,
  setAuth,
  getAuth,
  KEYS,
  type Catalog,
  type Customer,
  type ApiProduct,
  type Warehouse,
} from "../lib/api";

export type CartLine = { product: ApiProduct; unitType: "SINGLE" | "PACK"; qty: number };

type AppState = {
  booting: boolean;
  customer: Customer | null;
  warehouse: Warehouse | null;
  warehouses: Warehouse[];
  catalog: Catalog | null;
  /** true while a network refresh of the catalog is in flight (first paint
   *  still comes instantly from the AsyncStorage cache) */
  catalogRefreshing: boolean;
  cart: CartLine[];
  // actions
  loginDone: (token: string, customer: Customer) => Promise<void>;
  refreshMe: () => Promise<void>;
  chooseWarehouse: (w: Warehouse) => Promise<void>;
  loadCatalog: () => Promise<void>;
  addToCart: (p: ApiProduct, unitType: "SINGLE" | "PACK", qty: number) => void;
  setLineQty: (productId: string, unitType: string, qty: number) => void;
  clearCart: () => void;
  logout: () => Promise<void>;
};

const CATALOG_CACHE_KEY = "dmk_catalog_cache_v1";

const Ctx = createContext<AppState | null>(null);

export const useApp = (): AppState => {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp outside provider");
  return v;
};

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [booting, setBooting] = useState(true);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [warehouse, setWarehouse] = useState<Warehouse | null>(null);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [catalogRefreshing, setCatalogRefreshing] = useState(false);
  const [cart, setCart] = useState<CartLine[]>([]);
  /** single in-flight catalog request — every caller awaits the same fetch */
  const catalogInFlight = React.useRef<Promise<void> | null>(null);

  const persistCart = (lines: CartLine[]) => {
    setCart(lines);
    AsyncStorage.setItem(KEYS.cart, JSON.stringify(lines)).catch(() => {});
  };

  /** Start the catalog fetch ONCE; concurrent callers share the same promise.
   *  Boot kicks this off during the 4-second intro so the homepage is already
   *  loaded the moment the splash fades — no extra wait on the Home tab. */
  const loadCatalog = React.useCallback(async (): Promise<void> => {
    if (catalogInFlight.current) return catalogInFlight.current;
    const run = (async () => {
      setCatalogRefreshing(true);
      try {
        const c = await endpoints.catalog();
        setCatalog(c);
        AsyncStorage.setItem(CATALOG_CACHE_KEY, JSON.stringify(c)).catch(() => {});
      } finally {
        catalogInFlight.current = null;
        setCatalogRefreshing(false);
      }
    })();
    catalogInFlight.current = run;
    return run;
  }, []);

  // boot — restore session → /me → warehouse, and paint the catalog from the
  // local cache IMMEDIATELY (stale-while-revalidate: the homepage renders with
  // last session's data in ~0 ms, the fresh copy lands in the background).
  useEffect(() => {
    (async () => {
      try {
        const [token, whRaw, cartRaw, catalogRaw] = await Promise.all([
          AsyncStorage.getItem(KEYS.token),
          AsyncStorage.getItem(KEYS.warehouse),
          AsyncStorage.getItem(KEYS.cart),
          AsyncStorage.getItem(CATALOG_CACHE_KEY),
        ]);
        if (cartRaw) {
          try {
            setCart(JSON.parse(cartRaw) as CartLine[]);
          } catch { /* ignore */ }
        }
        if (catalogRaw) {
          try {
            setCatalog(JSON.parse(catalogRaw) as Catalog);
          } catch { /* ignore */ }
        }
        // warm the network catalog DURING the intro splash — parallel with /me
        loadCatalog().catch(() => {});
        if (token) {
          setAuth(token, "");
          try {
            const me = await endpoints.me();
            setCustomer(me.customer);
            setWarehouses(me.warehouses ?? []);
            if (whRaw) {
              const wh = (me.warehouses ?? []).find((w) => w.id === whRaw);
              if (wh) {
                setWarehouse(wh);
                setAuth(token, wh.id);
              }
            }
          } catch {
            // token expired/invalid → clean session
            setAuth("", "");
            await AsyncStorage.removeItem(KEYS.token).catch(() => {});
            setCustomer(null);
          }
        }
      } finally {
        setBooting(false);
      }
    })();
    // loadCatalog is a stable useCallback — safe to omit from deps
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loginDone = async (token: string, cust: Customer) => {
    await AsyncStorage.setItem(KEYS.token, token).catch(() => {});
    setAuth(token, "");
    setCustomer(cust);
    try {
      // /me is the source of truth for the session customer — it carries the
      // admin's per-customer rate-visibility flags (pickupHidden/deliveryHidden)
      // that the login response omits, plus the warehouse list.
      const me = await endpoints.me();
      setCustomer(me.customer);
      setWarehouses(me.warehouses ?? []);
    } catch { /* keep the login-response customer */ }
  };

  const refreshMe = async () => {
    const me = await endpoints.me();
    setCustomer(me.customer);
    setWarehouses(me.warehouses ?? []);
    setWarehouse((cur) => (me.warehouses ?? []).find((w) => w.id === cur?.id) ?? cur);
  };

  const chooseWarehouse = async (w: Warehouse) => {
    const { token } = getAuth();
    setWarehouse(w);
    setAuth(token, w.id);
    await AsyncStorage.setItem(KEYS.warehouse, w.id).catch(() => {});
    if (token) await endpoints.selectWarehouse(w.id).catch(() => {});
    // warehouse scope changes the product/brand payloads → refresh the cache
    loadCatalog().catch(() => {});
  };

  const addToCart = (p: ApiProduct, unitType: "SINGLE" | "PACK", qty: number) => {
    const idx = cart.findIndex((l) => l.product.id === p.id && l.unitType === unitType);
    const lines = [...cart];
    if (idx >= 0) lines[idx] = { ...lines[idx], qty: lines[idx].qty + qty };
    else lines.push({ product: p, unitType, qty });
    persistCart(lines);
  };

  const setLineQty = (productId: string, unitType: string, qty: number) => {
    const lines = cart
      .map((l) => (l.product.id === productId && l.unitType === unitType ? { ...l, qty } : l))
      .filter((l) => l.qty > 0);
    persistCart(lines);
  };

  const clearCart = () => persistCart([]);

  const logout = async () => {
    setAuth("", "");
    setCustomer(null);
    setWarehouse(null);
    setCart([]);
    await Promise.all([
      AsyncStorage.removeItem(KEYS.token),
      AsyncStorage.removeItem(KEYS.warehouse),
      AsyncStorage.removeItem(KEYS.cart),
    ]).catch(() => {});
  };

  const value = useMemo<AppState>(
    () => ({
      booting, customer, warehouse, warehouses, catalog, catalogRefreshing, cart,
      loginDone, refreshMe, chooseWarehouse, loadCatalog, addToCart, setLineQty, clearCart, logout,
    }),
    [booting, customer, warehouse, warehouses, catalog, catalogRefreshing, cart, loadCatalog],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const cartCount = (cart: CartLine[]) => cart.reduce((n, l) => n + l.qty, 0);
