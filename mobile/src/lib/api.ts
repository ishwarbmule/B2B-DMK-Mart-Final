/**
 * DMK Mart customer app — API client.
 * Talks to the same backend as the website (b2b-dmk-mart.vercel.app):
 *   • x-customer-token header  — login token (30-day HMAC)
 *   • x-warehouse-id header    — the chosen godown (products API scope)
 */
const BASE = "https://b2b-dmk-mart.vercel.app";

export type Customer = {
  id: string;
  name: string;
  shopName: string;
  phone: string;
  email: string;
  customerType: string;
  tier: string;
  status: string;
  city: string;
  pincode: string;
  gstin: string;
  address: string;
  orders: number;
  totalSpent: number;
  mustChangePassword: boolean;
  /** customer-wide rate visibility — the admin can switch a whole rate off for
   *  this buyer ("no pickup pricing showing" / "no delivery pricing showing") */
  pickupHidden?: boolean;
  deliveryHidden?: boolean;
  /** store location pin + PROFILE GATE — buying is locked until the profile
   *  (identity + store location pin + store photo) is complete (owner rule) */
  lat?: number | null;
  lng?: number | null;
  geoSource?: string;
  storePhotos?: string[];
  profileComplete?: boolean;
  missingProfile?: string[];
};

export type Warehouse = {
  id: string;
  name: string;
  city: string;
  address?: string;
  phone?: string;
  image?: string;
  isDefault?: boolean;
};

export type ApiProduct = {
  id: string;
  sku: string;
  slug: string;
  name: string;
  dealerPrice: number;
  basePrice: number;
  mrp: number;
  tier1: number;
  tier2: number;
  tier3: number;
  tier4: number;
  tier5: number;
  locPrice?: { dealerPrice: number; mrp?: number; deliveryRate?: number } | null;
  packPrice: number;
  packQty: number;
  piecesPerBox: number;
  unit: string;
  barcode: string;
  gst: number;
  image: string;
  inStock: boolean;
  isHot: boolean;
  isTop: boolean;
  isFeatured: boolean;
  isDeal: boolean;
  dealPrice: number;
  active: boolean;
  rating: number;
  reviewCount: number;
  company: string;
  /** per-product rate visibility after the server applied this buyer's rules */
  pickupHidden?: boolean;
  deliveryHidden?: boolean;
  brand: { name: string; slug: string; logo: string } | null;
  topId: string;
  midId: string;
  endId: string;
};

export type TopCategory = { id: string; name: string; emoji: string; image: string; color: string; productCount?: number; mids?: MidCategory[] };
export type MidCategory = { id: string; name: string; ends?: { id: string; name: string }[] };
export type Brand = { id: string; name: string; slug: string; logo: string; color?: string; _count?: { products: number } };
export type Slider = {
  id: string;
  heading: string;
  content: string;
  image: string;
  mobileImage: string;
  buttonText: string;
  buttonUrl: string;
  kicker: string;
  highlight: string;
  chips: string;
  textColor: string;
  /* Homepage Editor slide styling — same fields the web HeroSlider consumes */
  position?: string;
  mobilePosition?: string;
  headingScale?: string;
  headingColors?: string;
  padTop?: number;
  padRight?: number;
  padBottom?: number;
  padLeft?: number;
  buttonBg?: string;
  buttonTextColor?: string;
};

/** Admin → Offers & Campaigns (hero slot) — auto banner above the homepage */
export type OfferNode = {
  id: string;
  name: string;
  headline: string;
  subText: string;
  ctaText: string;
  ctaUrl: string;
  bannerImage?: string;
  contentPosition?: string;
  discountType?: string;
  discountValue?: number;
  minOrder?: number;
  bgColor: string;
  textColor: string;
  kickerColor?: string;
  kickerSize?: number;
  kickerSizeM?: number;
  headlineColor?: string;
  headlineSize?: number;
  headlineSizeM?: number;
  subColor?: string;
  subSize?: number;
  subSizeM?: number;
  buttonBg?: string;
  buttonTextColor?: string;
  buttonSizeM?: number;
  marqueeBg?: string;
  marqueeTextColor?: string;
  marqueeSize?: number;
  marqueeSizeM?: number;
  padTop?: number;
  padRight?: number;
  padBottom?: number;
  padLeft?: number;
  padTopM?: number;
  padRightM?: number;
  padBottomM?: number;
  padLeftM?: number;
};

/** Admin → Coupons (show-on-home) — ticker under Deals of the Day */
export type CouponNode = {
  id: string;
  code: string;
  headline: string;
  subText: string;
  type: string;
  value: number;
  minOrder: number;
  maxDiscount: number;
  bgColor: string;
  textColor: string;
};

/** Admin → Brand Ads (Sponsored Promotions strip) */
export type AdNode = {
  id: string;
  title: string;
  image: string;
  link: string;
  active: boolean;
  brand?: { name: string; slug: string } | null;
};
export type SalesPerson = { id: string; name: string };
export type Company = { name: string; count: number; logo?: string };

export type Catalog = {
  tops: TopCategory[];
  brands: Brand[];
  sliders: Slider[];
  ads: AdNode[];
  settings: Record<string, string>;
  warehouses: Warehouse[];
  salespersons: SalesPerson[];
  activeOffer: OfferNode | null;
  homeCoupons: CouponNode[];
};

export type OrderItem = { id: string; name?: string; unitType?: string; qty?: number; unitPrice?: number; total?: number };

export type ApiOrder = {
  id: string;
  invoiceNo: string;
  createdAt: string;
  confirmedAt: string | null;
  grandTotal: number;
  itemTotal: number;
  deliveryFee: number;
  discount: number;
  gstAmount: number;
  totalSavings: number;
  totalCases: number;
  totalUnits: number;
  itemCount?: number;
  items: OrderItem[];
  customerName: string;
  phone: string;
  addressLine: string;
  city: string;
  paymentMethod: string;
  fulfillment?: string;
  status?: string;
};

export type MeResponse = {
  customer: Customer;
  nearestWarehouse: Warehouse | null;
  warehouses: Warehouse[];
  recentOrders: ApiOrder[];
};

export type ProductsResponse = {
  products: ApiProduct[];
  total: number;
  page: number;
  pages: number;
  buyerWarehouse?: string;
};

export type Bill = {
  itemTotal: number;
  slabPct: number;
  slabDisc: number;
  couponDisc: number;
  discount: number;
  gstAmount: number;
  deliveryFee: number;
  grandTotal: number;
  totalSavings: number;
  totalPieces: number;
  fulfillment: string;
  pickupWarehouseName?: string;
};

// ── token / warehouse persistence ─────────────────────────
export const KEYS = { token: "dmk_token", warehouse: "dmk_warehouse", cart: "dmk_cart" };

let authToken = "";
let warehouseId = "";

export function setAuth(token: string, whId: string) {
  authToken = token;
  warehouseId = whId;
}

export function getAuth() {
  return { token: authToken, warehouseId };
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...(init.headers as Record<string, string>),
  };
  if (authToken) headers["x-customer-token"] = authToken;
  if (warehouseId) headers["x-warehouse-id"] = warehouseId;
  const res = await fetch(BASE + path, { ...init, headers });
  const text = await res.text();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  if (!res.ok) {
    const msg =
      data && typeof data === "object" && "error" in data && typeof (data as { error: unknown }).error === "string"
        ? (data as { error: string }).error
        : `Request failed (${res.status})`;
    throw new ApiError(msg, res.status);
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body: unknown) => request<T>(path, { method: "POST", body: JSON.stringify(body) }),
  patch: <T>(path: string, body: unknown) => request<T>(path, { method: "PATCH", body: JSON.stringify(body) }),
  del: <T>(path: string, body?: unknown) => request<T>(path, { method: "DELETE", body: body === undefined ? undefined : JSON.stringify(body) }),
};

// ── endpoints ──────────────────────────────────────────────
export const endpoints = {
  login: (identifier: string, password: string) =>
    api.post<{ ok: boolean; token: string; customer: Customer }>("/api/auth/login", { identifier, password }),
  register: (body: Record<string, unknown>) =>
    api.post<{ ok: boolean; message: string }>("/api/auth/register", body),
  geocode: (q: string) => api.get<{ results: { label: string; lat: number; lng: number }[] }>(`/api/geocode?q=${encodeURIComponent(q)}`),
  me: () => api.get<MeResponse>("/api/auth/me"),
  catalog: () => api.get<Catalog>("/api/catalog"),
  companies: () => api.get<{ companies: Company[] }>("/api/companies"),
  selectWarehouse: (warehouseId: string) => api.post<{ ok: boolean; warehouse: Warehouse }>("/api/auth/select-warehouse", { warehouseId }),
  changePassword: (currentPassword: string, newPassword: string) =>
    api.post<{ ok: boolean }>("/api/auth/change-password", { currentPassword, newPassword }),
  products: (params: Record<string, string | number>) => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== "" && v != null) sp.set(k, String(v));
    return api.get<ProductsResponse>(`/api/products?${sp.toString()}`);
  },
  placeOrder: (body: Record<string, unknown>) =>
    api.post<{ ok: boolean; orderId: string; invoiceNo: string; otp: string; bill: Bill }>("/api/orders", body),
  /** profile editor (My Account → Edit Profile) — the same PATCH /api/auth/me
   *  the website uses; lat/lng drop the store-location pin (profile gate) */
  updateProfile: (body: Record<string, unknown>) =>
    api.patch<{ ok: boolean; customer: Customer }>("/api/auth/me", body),
  /** store photo upload (multipart, Cloudinary server-side) — profile gate needs ≥1 */
  uploadStorePhoto: async (fileUri: string, fileName: string, mimeType: string): Promise<{ photos: string[] }> => {
    const form = new FormData();
    // React Native FormData file part — { uri, name, type } (not a web Blob)
    form.append("photos", { uri: fileUri, name: fileName, type: mimeType } as unknown as Blob);
    const headers: Record<string, string> = {};
    if (authToken) headers["x-customer-token"] = authToken;
    if (warehouseId) headers["x-warehouse-id"] = warehouseId;
    const res = await fetch(`${BASE}/api/account/store-photos`, { method: "POST", headers, body: form });
    const text = await res.text();
    let data: { photos?: string[]; error?: string } = {};
    try { data = JSON.parse(text); } catch { /* keep empty */ }
    if (!res.ok) throw new ApiError(data.error || `Upload failed (${res.status})`, res.status);
    return { photos: data.photos ?? [] };
  },
  deleteStorePhoto: (url: string) =>
    api.del<{ photos: string[] }>("/api/account/store-photos", { url }),
  /** admin-edited homepage texts (LiveText overrides + bundled defaults) */
  siteContent: () => api.get<{ overrides: Record<string, string>; defaults: Record<string, string> }>("/api/site-content"),
};
