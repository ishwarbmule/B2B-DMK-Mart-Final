"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import {
  LayoutDashboard, Globe, Package, Building2, ShoppingCart,
  Users, LogOut, Menu, X, Eye, Settings2, ChevronRight, Megaphone,
  Barcode as BarcodeIcon, BadgePercent, IndianRupee, Wallet, FileSpreadsheet,
  MapPin, BookOpen, Warehouse as WarehouseIcon, RefreshCcw,
  Database, QrCode, Loader2, Truck as TruckIcon,
} from "lucide-react";
import { toast } from "sonner";

/* ── lazy admin modules ──────────────────────────────────────────────────────
 * Every module used to ship in the admin bundle at once (22 eager imports —
 * the WHOLE portal JS loaded before the dashboard could paint). Only ONE
 * module renders at a time (the switch below), so each is now a lazy chunk:
 * the dashboard paints after the shell alone, and a module's code loads the
 * first time it is opened. Same components, same props — zero behavior change. */
const moduleLoading = () => (
  <div className="flex items-center gap-2 p-10 text-sm text-gray-400">
    <Loader2 className="h-4 w-4 animate-spin" /> Loading module…
  </div>
);
/* eslint-disable @typescript-eslint/no-explicit-any — modules keep their real
 * prop types at their (unchanged) call sites; the lazy wrapper only delays
 * the chunk load. */
/* The loader MUST resolve to the COMPONENT (`.then((m) => m.ExportName)`), never
 * to the module namespace: these files have named exports only, and React #306
 * ("Element type is invalid … got: object Module") crashes the whole portal.
 * This is exactly the ERP Sync client-side exception of Dec 2026. */
const lazyAdmin = (loader: () => Promise<any>): React.ComponentType<any> =>
  dynamic(loader, { loading: moduleLoading, ssr: false }) as React.ComponentType<any>;

const DashboardModule = lazyAdmin(() => import("./business-modules-1").then((m) => m.DashboardModule));
const CustomersModule = lazyAdmin(() => import("./business-modules-1").then((m) => m.CustomersModule));
const PricingModule = lazyAdmin(() => import("./business-modules-1").then((m) => m.PricingModule));
const CompanyProductsModule = lazyAdmin(() => import("./business-modules-1").then((m) => m.CompanyProductsModule));
const FinancialModule = lazyAdmin(() => import("./business-modules-2").then((m) => m.FinancialModule));
const ReportsModule = lazyAdmin(() => import("./business-modules-2").then((m) => m.ReportsModule));
const WebsiteModule = lazyAdmin(() => import("./business-modules-2").then((m) => m.WebsiteModule));
const HomeEditorModule = lazyAdmin(() => import("./business-modules-2").then((m) => m.HomeEditorModule));
const ProductsModule = lazyAdmin(() => import("./products-module").then((m) => m.ProductsModule));
const OrdersModule = lazyAdmin(() => import("./orders-module").then((m) => m.OrdersModule));
const ApprovalsModule = lazyAdmin(() => import("./approvals-module").then((m) => m.ApprovalsModule));
const WarehouseStockModule = lazyAdmin(() => import("./warehouse-stock-module").then((m) => m.WarehouseStockModule));
const WarehousesModule = lazyAdmin(() => import("./warehouses-module").then((m) => m.WarehousesModule));
const SettingsModule = lazyAdmin(() => import("./settings-module").then((m) => m.SettingsModule));
const BrandsModule = lazyAdmin(() => import("./brands-module").then((m) => m.BrandsModule));
const ErpDirectModule = lazyAdmin(() => import("./erp-direct-module").then((m) => m.ErpDirectModule));
const BarcodeStudio = lazyAdmin(() => import("./barcode-studio").then((m) => m.BarcodeStudio));
const SalesTeamModule = lazyAdmin(() => import("./staff-modules").then((m) => m.SalesTeamModule));
const WarehouseManagersModule = lazyAdmin(() => import("./staff-modules").then((m) => m.WarehouseManagersModule));
const StoreMapModule = lazyAdmin(() => import("./store-map-module").then((m) => m.StoreMapModule));
const BrochureModule = lazyAdmin(() => import("./brochure-module").then((m) => m.BrochureModule));
const LiveEditorModule = lazyAdmin(() => import("./live-editor-module").then((m) => m.LiveEditorModule));
const LoginPageManagement = lazyAdmin(() => import("./login-page-module").then((m) => m.LoginPageManagement));
const B2bCustomersModule = lazyAdmin(() => import("./b2b-customers-module").then((m) => m.B2bCustomersModule));
const TripCampaignsModule = lazyAdmin(() => import("./trip-campaigns-module").then((m) => m.TripCampaignsModule));
const CrudModule = lazyAdmin(() => import("./ui-bits").then((m) => m.CrudModule));
import { CONFIGS } from "./crud-configs";

type ModuleId = string;

const NAV: { group: string; items: { id: ModuleId; label: string; icon: React.ComponentType<{ className?: string }>; sub?: { id: string; label: string }[]; href?: string }[] }[] = [
  { group: "Command Center", items: [
    { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
    { id: "financial", label: "Financial Section", icon: Wallet },
    { id: "reports", label: "Reports & Exports", icon: FileSpreadsheet },
    { id: "brochure", label: "Download Brochure", icon: BookOpen },
  ]},
  { group: "Catalog & Pricing", items: [
    { id: "products", label: "Product Management", icon: Package, sub: [
      { id: "products", label: "Products & Sections" },
      { id: "tops", label: "Top Categories" },
      { id: "mids", label: "Mid Categories" },
      { id: "ends", label: "End Categories" },
    ]},
    { id: "brands", label: "Brand Management", icon: Building2, sub: [
      { id: "brands", label: "Brands" },
      { id: "brand-products", label: "Company Products" },
    ]},
    { id: "pricing", label: "Products Pricing", icon: IndianRupee },
  ]},
  { group: "Sales & Fulfilment", items: [
    { id: "orders", label: "Orders & Estimates", icon: ShoppingCart },
    { id: "barcodes", label: "Barcode Printing", icon: BarcodeIcon },
  ]},
  { group: "Inventory & Warehouses", items: [
    { id: "warehouses", label: "Warehouses", icon: WarehouseIcon },
    { id: "warehouseStock", label: "Warehouse Stock", icon: Package },
  ]},
  { group: "Growth", items: [
    { id: "offers", label: "Offers & Coupons", icon: BadgePercent, sub: [
      { id: "offers", label: "Offers / Big Sale Days" },
      { id: "coupons", label: "Coupons" },
    ]},
    { id: "ads", label: "Brand Ads", icon: Megaphone },
  ]},
  { group: "People", items: [
    { id: "salesTeam", label: "Salesperson Management", icon: Users },
    { id: "warehouseManagers", label: "Warehouse Managers", icon: Users },
    { id: "storeMap", label: "Store Map", icon: MapPin },
    { id: "approvals", label: "Buyer Approvals", icon: Users },
    { id: "customers", label: "Customer Management", icon: Users },
    { id: "b2bCustomers", label: "B2B Customers (ERP)", icon: Database },
  ]},
  { group: "WhatsApp", items: [
    { id: "whatsappQr", label: "WhatsApp QR Device", icon: QrCode, href: "/admin/whatsapp" },
  ]},
  { group: "Website & System", items: [
    { id: "erpDirect", label: "ERP Sync", icon: RefreshCcw },
    { id: "tripCampaigns", label: "Trip Campaigns", icon: TruckIcon },
    { id: "website", label: "Website Management", icon: Globe, sub: [
      { id: "liveEditor", label: "Live Visual Editor" },
      { id: "loginPage", label: "Login Page Management" },
      { id: "website", label: "Pages / SEO / Robots" },
      { id: "sliders", label: "Hero Section (Sliders)" },
      { id: "homeEditor", label: "Homepage Editor (v2)" },
      { id: "seoMeta", label: "SEO Manager" },
    ]},
    { id: "settings", label: "Settings", icon: Settings2 },
  ]},
];

export function AdminPortal() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [loginId, setLoginId] = useState("");
  const [password, setPassword] = useState("");
  const [signing, setSigning] = useState(false);
  const [active, setActive] = useState<ModuleId>("dashboard");
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // Boot diagnostics — a stale token used to let every module fire its own 401
  // ("Unauthorized" toasts + empty panels) before the first one cleared it.
  // Now the saved token is validated ONCE before anything renders.
  const [booting, setBooting] = useState(true);
  const [bootMsg, setBootMsg] = useState<string | null>(null);
  const BUILD = process.env.NEXT_PUBLIC_PORTAL_BUILD || "dev";

  /** Validate a token against a cheap admin endpoint; returns the HTTP status (0 = network error). */
  const checkToken = useCallback(async (t: string): Promise<number> => {
    try {
      const res = await fetch("/api/admin/stats", { headers: { authorization: `Bearer ${t}` }, cache: "no-store" });
      return res.status;
    } catch {
      return 0;
    }
  }, []);

  useEffect(() => {
    const t = localStorage.getItem("dmk-admin-token");
    if (!t) { setBooting(false); return; }
    checkToken(t).then((status) => {
      if (status === 401) {
        localStorage.removeItem("dmk-admin-token");
        setBootMsg("Saved session expired — sign in again.");
      } else if (status === 200) {
        setToken(t);
      } else if (status === 0) {
        setToken(t); // network hiccup — keep token, modules will retry
      } else {
        // server error while validating — keep the token but tell the user
        setToken(t);
        setBootMsg(`Warning: server returned ${status} while checking the saved session.`);
      }
      setBooting(false);
    });
  }, [checkToken]);

  const call = useMemo(
    () => async (path: string, init?: RequestInit) => {
      const res = await fetch(path, {
        ...init,
        headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...(init?.headers || {}) },
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        localStorage.removeItem("dmk-admin-token");
        setToken(null);
        throw new Error("Session expired — sign in again");
      }
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
      return data;
    },
    [token]
  );

  const signIn = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setSigning(true);
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ loginId, password }),
      });
      const data = await res.json();
      if (!res.ok) { toast.error(data.error || "Invalid credentials"); return; }
      localStorage.setItem("dmk-admin-token", data.token);
      setToken(data.token);
      toast.success("Welcome back, Super Admin!");
      // Verify the fresh session immediately — if the server somehow rejects
      // its own brand-new token (env/deploy skew), say so exactly.
      const status = await checkToken(data.token);
      if (status !== 200 && status !== 0) {
        toast.error(`Session check failed (HTTP ${status}) — hard refresh (Ctrl+Shift+R) and sign in again.`);
      }
    } catch {
      toast.error("Network error");
    } finally {
      setSigning(false);
    }
  };

  const signOut = () => {
    localStorage.removeItem("dmk-admin-token");
    setToken(null);
    router.push("/");
  };

  if (booting) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-black">
        <p className="text-xs font-medium text-gray-500">Checking session…</p>
      </div>
    );
  }

  if (!token) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-black p-4">
        <div className="w-full max-w-sm rounded-3xl border border-gray-800 bg-gray-950 p-8">
          <div className="mb-6 flex flex-col items-center gap-2 text-center">
            <Image src="/dmk-logo.png" alt="DMK Mart" width={56} height={56} className="h-14 w-14 rounded-full" unoptimized />
            <h1 className="text-lg font-semibold text-white">DMK Mart <span className="text-yellow-400">Super Admin</span></h1>
            <p className="text-[11px] text-gray-500">B2B Administration Portal · secure sign-in</p>
          </div>
          {bootMsg && (
            <div className="mb-3 rounded-xl border border-yellow-400/30 bg-yellow-400/10 px-3 py-2 text-[11px] font-semibold text-yellow-300">{bootMsg}</div>
          )}
          <form onSubmit={signIn} className="space-y-3">
            <input
              value={loginId}
              onChange={(e) => setLoginId(e.target.value)}
              placeholder="Login ID"
              className="h-11 w-full rounded-xl border border-gray-800 bg-gray-900 px-3.5 text-sm text-white outline-none placeholder:text-gray-600 focus:border-yellow-400"
              required
            />
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password"
              className="h-11 w-full rounded-xl border border-gray-800 bg-gray-900 px-3.5 text-sm text-white outline-none placeholder:text-gray-600 focus:border-yellow-400"
              required
            />
            <button
              type="submit"
              disabled={signing}
              className="h-11 w-full rounded-lg bg-yellow-400 text-sm font-semibold text-black transition-colors hover:bg-yellow-300 disabled:opacity-60"
            >
              {signing ? "Signing in…" : "Sign In to Portal"}
            </button>
          </form>
          <p className="mt-4 text-center text-[10px] text-gray-600">ID: <b className="text-gray-400">B2B DMK Mart</b> · Password: <b className="text-gray-400">1234</b></p>
          <p className="mt-2 text-center text-[10px] text-gray-700">build <b className="text-gray-500">{BUILD}</b> · seeing “Unauthorized” in modules? Hard refresh (Ctrl+Shift+R), then sign in again.</p>
        </div>
      </div>
    );
  }

  const renderModule = () => {
    switch (active) {
      case "dashboard": return <DashboardModule token={token} />;
      case "products": return <ProductsModule token={token} />;
      case "orders": return <OrdersModule token={token} />;
      case "approvals": return <ApprovalsModule token={token} />;
      case "warehouseStock": return <WarehouseStockModule token={token} />;
      case "warehouses": return <WarehousesModule token={token} />;
      case "barcodes": return <BarcodeStudio token={token} />;
      case "customers": return <CustomersModule token={token} />;
      case "b2bCustomers": return <B2bCustomersModule token={token} />;
      case "storeMap": return <StoreMapModule token={token} />;
      case "brochure": return <BrochureModule token={token} />;
      case "salesTeam": return <SalesTeamModule token={token} />;
      case "warehouseManagers": return <WarehouseManagersModule token={token} />;
      case "pricing": return <PricingModule token={token} />;
      case "financial": return <FinancialModule token={token} />;
      case "reports": return <ReportsModule token={token} />;
      case "website": return <WebsiteModule token={token} />;
      case "liveEditor": return <LiveEditorModule token={token} />;
      case "loginPage": return <LoginPageManagement token={token} />;
      case "homeEditor": return <HomeEditorModule token={token} />;
      case "erpDirect": return <ErpDirectModule token={token} />;
      case "tripCampaigns": return <TripCampaignsModule token={token} />;
      case "settings": return <SettingsModule token={token} />;
      case "brands": return <BrandsModule token={token} />;
      case "brand-products": return <CompanyProductsModule token={token} />;
      default: {
        const cfg = CONFIGS[active];
        if (!cfg) return <p className="rounded-xl border border-dashed p-10 text-center text-sm text-gray-400">Module not found.</p>;
        return (
          <CrudModule
            key={active}
            entity={active}
            title={cfg.title}
            sub={cfg.sub}
            nameField={cfg.nameField}
            fields={cfg.fields}
            columns={cfg.columns}
            tableImage={cfg.tableImage}
            presets={cfg.presets}
            token={token}
          />
        );
      }
    }
  };

  const activeLabel = NAV.flatMap((g) => g.items).find((i) => i.id === active || i.sub?.some((s) => s.id === active))?.label ?? "Admin";

  return (
    <div className="min-h-screen bg-gray-50">
      {/* top bar */}
      <div className="sticky top-0 z-40 flex h-14 items-center justify-between border-b border-black bg-black px-4">
        <div className="flex items-center gap-3">
          <button onClick={() => setSidebarOpen((s) => !s)} className="text-gray-400 transition-colors hover:text-white lg:hidden" aria-label="Toggle sidebar">
            {sidebarOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
          <Image src="/dmk-logo.png" alt="DMK" width={30} height={30} className="h-[30px] w-[30px] rounded-full" unoptimized />
          <p className="text-[14px] font-semibold text-white">DMK Mart <span className="hidden text-yellow-400 sm:inline">Super Admin</span></p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => router.push("/admin/whatsapp")} className="flex h-8 items-center gap-1.5 rounded-lg border border-emerald-600 bg-emerald-600/10 px-3 text-[12px] font-semibold text-emerald-400 transition-colors hover:bg-emerald-600/20">
            <QrCode className="h-3.5 w-3.5" /> WhatsApp QR
          </button>
          <button onClick={() => router.push("/")} className="flex h-8 items-center gap-1.5 rounded-lg border border-gray-700 px-3 text-[12px] font-medium text-gray-300 transition-colors hover:bg-gray-900">
            <Eye className="h-3.5 w-3.5" /> View store
          </button>
          <button onClick={signOut} className="flex h-8 items-center gap-1.5 rounded-lg bg-yellow-400 px-3 text-[12px] font-semibold text-black transition-colors hover:bg-yellow-300">
            <LogOut className="h-3.5 w-3.5" /> Logout
          </button>
        </div>
      </div>

      <div className="flex">
        {/* sidebar */}
        <aside
          className={`fixed inset-y-14 left-0 z-30 w-[260px] overflow-y-auto border-r border-gray-800 bg-gray-950 pb-8 transition-transform lg:sticky lg:top-14 lg:h-[calc(100vh-3.5rem)] lg:translate-x-0 ${sidebarOpen ? "translate-x-0" : "-translate-x-full"}`}
        >
          <nav className="px-2 py-3">
            {NAV.map((g, gi) => (
              <div key={g.group} className="mb-1">
                <p className={`px-3 pb-2 ${gi === 0 ? "pt-2" : "pt-6"} text-[11px] text-gray-500`}>{g.group}</p>
                {g.items.map((it) => {
                  const isOpen = openGroup === it.id;
                  const isActive = active === it.id || it.sub?.some((s) => s.id === active);
                  const Icon = it.icon;
                  return (
                    <div key={it.id}>
                      <button
                        onClick={() => {
                          if (it.href) { router.push(it.href); setSidebarOpen(false); return; }
                          if (it.sub) setOpenGroup(isOpen ? null : it.id);
                          else { setActive(it.id); setSidebarOpen(false); }
                        }}
                        className={`flex h-9 w-full items-center gap-2.5 rounded-lg px-3 text-left text-[13px] transition-colors ${isActive ? "bg-yellow-400 font-medium text-black" : "text-gray-400 hover:bg-gray-900 hover:text-white"}`}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        <span className="flex-1">{it.label}</span>
                        {it.sub && <ChevronRight className={`h-3 w-3 transition-transform ${isOpen ? "rotate-90" : ""}`} />}
                      </button>
                      {it.sub && isOpen && (
                        <div className="ml-[26px] mt-0.5 space-y-0.5 border-l border-gray-800 pl-3">
                          {it.sub.map((s) => (
                            <button
                              key={s.id}
                              onClick={() => { setActive(s.id); setSidebarOpen(false); }}
                              className={`block h-8 w-full rounded-md px-2.5 text-left text-[12px] leading-8 transition-colors ${active === s.id ? "bg-gray-800 text-yellow-400" : "text-gray-500 hover:text-white"}`}
                            >
                              {s.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </nav>
        </aside>

        {sidebarOpen && <div className="fixed inset-0 z-20 bg-black/50 lg:hidden" onClick={() => setSidebarOpen(false)} />}

        {/* main */}
        <main className="min-w-0 flex-1 px-4 py-6 md:px-6 lg:px-8">
          <div className="mx-auto max-w-[1600px]">
            <p className="mb-5 text-[12px] text-gray-400">{activeLabel}</p>
            {renderModule()}
          </div>
        </main>
      </div>
    </div>
  );
}
