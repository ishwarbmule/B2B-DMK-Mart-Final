export interface TopCategoryNode {
  id: string;
  name: string;
  emoji: string;
  image: string;
  color: string;
  sortOrder: number;
  productCount?: number;
  mids: {
    id: string;
    name: string;
    ends: { id: string; name: string }[];
  }[];
}

export interface BrandNode {
  id: string;
  name: string;
  slug: string;
  logo: string;
  tagline?: string;
  isFeatured: boolean;
  _count?: { products: number };
}

export interface OfferNode {
  id: string;
  name: string;
  slug: string;
  type: string;
  headline: string;
  subText: string;
  ctaText: string;
  ctaUrl: string;
  bannerImage?: string;
  contentPosition?: string; // TOP-LEFT | TOP-RIGHT | CENTER | BOTTOM-LEFT | BOTTOM-RIGHT
  discountType?: string; // PERCENT | AMOUNT
  discountValue?: number;
  minOrder?: number;
  bgColor: string;
  textColor: string;
  // Offer style v2 — per-element admin styling, separate laptop & mobile values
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
  buttonSize?: number;
  buttonSizeM?: number;
  padTop?: number;
  padBottom?: number;
  padLeft?: number;
  padRight?: number;
  padTopM?: number;
  padBottomM?: number;
  padLeftM?: number;
  padRightM?: number;
  marqueeBg?: string;
  marqueeTextColor?: string;
  marqueeSize?: number;
  marqueeSizeM?: number;
  heroSlot: boolean;
  startAt?: string | null;
  endAt?: string | null;
}

export interface CouponNode {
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
}

export interface SliderRow {
  id: string;
  heading: string;
  content: string;
  buttonText: string;
  buttonUrl: string;
  image: string;
  mobileImage?: string;
  kicker?: string;
  highlight?: string;
  chips?: string;
  tagline?: string;
  mobilePosition?: string;
  textColor?: string;
  headingScale?: string;
  position: string;
  // Hero v5 — per-element styling controls
  kickerColor?: string;
  kickerSize?: number;
  headingColor?: string;
  headingSize?: number;
  headingColors?: string;
  highlightColor?: string;
  contentColor?: string;
  contentSize?: number;
  taglineColor?: string;
  buttonBg?: string;
  buttonTextColor?: string;
  padTop?: number;
  padBottom?: number;
  padLeft?: number;
  padRight?: number;
}

export interface AdRow {
  id: string;
  title: string;
  link: string;
  image: string;
  brand?: { name: string; slug: string } | null;
}

export interface CatalogPayload {
  tops: TopCategoryNode[];
  brands: BrandNode[];
  sliders: SliderRow[];
  ads: AdRow[];
  settings: Record<string, string>;
  stats: { products: number; stores: number; brands: number };
  activeOffer: OfferNode | null;
  homeCoupons: CouponNode[];
  footerPages: { slug: string; title: string; type: string }[];
  /** active warehouses — powers the mandatory warehouse filter in every catalog filter panel */
  warehouses: { id: string; name: string; city: string; isDefault: boolean }[];
  /** salesman list (admin-managed) — the cart requires the buyer to pick one before checkout */
  salespersons: { id: string; name: string }[];
}

export interface DProduct {
  id: string;
  sku: string;
  slug?: string;
  name: string;
  dealerPrice: number;
  basePrice: number;
  mrp: number;
  // Task 15: slab prices ride on every product payload — the client pricing engine
  // (lib/pricing.ts) picks the slab: buyer's tier when logged in, wholesale (tier2) otherwise.
  tier1?: number;
  tier2?: number;
  tier3?: number;
  tier4?: number;
  tier5?: number;
  /** admin-set per-piece delivery rate — the FIXED DELIVERY price billed on delivery
   *  orders, same for every customer, never changes with tier (owner rule) */
  deliveryRate?: number;
  // CUSTOMER-WIDE PRICE AUTHORITY — the admin can switch an entire rate OFF for
  // one buyer ("no pickup pricing showing" / "no delivery pricing showing").
  // True = this buyer must NEVER see that rate: product cards drop the row,
  // the detail buy box loses the mode card, cart/checkout hide the option and
  // /api/orders refuses orders in the hidden mode.
  pickupHidden?: boolean;
  deliveryHidden?: boolean;
  // Location pricing: the logged-in buyer's city override, resolved server-side
  // from Product.locationPrices — DISPLAY ONLY (city MRP for the strike-through);
  // the two billed rates follow the owner rules in lib/pricing.ts.
  locPrice?: { dealerPrice?: number; mrp?: number; deliveryRate?: number };
  packPrice?: number;
  packQty: number;
  piecesPerBox?: number;
  unit?: string;
  stock: number;
  /** availability flag — buyer payloads never carry the raw stock number, only
   *  this boolean (server-side from the live stock) */
  inStock?: boolean;
  barcode: string;
  gst: number;
  image: string;
  isHot: boolean;
  isTop: boolean;
  isFeatured: boolean;
  isDeal?: boolean;
  dealPrice?: number;
  active: boolean;
  rating?: number;
  reviewCount?: number;
  company: string; // brand = the ERP company — sections group by it
  brand?: { name: string; slug: string; logo?: string };
  top?: { name: string };
  mid?: { name: string };
  end?: { name: string };
}

export interface OrderItemRow {
  id: string;
  productId: string;
  sku: string;
  name: string;
  image: string;
  unitType: string;
  packQty: number;
  qty: number;
  pieces: number;
  unitPrice: number;
  gst: number;
  hsn: string;
  total: number;
  barcode: string;
  serialNo?: number;
  lineStatus?: string; // OK | NEXT_PLAN
  plannedNote?: string;
}

export interface OrderRow {
  id: string;
  invoiceNo: string;
  otp?: string;
  items?: OrderItemRow[];
  customerId?: string;
  totalPieces?: number;
  itemTotal: number;
  gstAmount: number;
  deliveryFee: number;
  discount: number;
  couponCode?: string;
  grandTotal: number;
  totalSavings: number;
  customerName: string;
  customerType?: string;
  priceTier?: string;
  phone: string;
  email: string;
  addressLine: string;
  city: string;
  pincode: string;
  zone: string;
  slot: string;
  paymentMethod: string;
  paymentStatus: string;
  shippingStatus: string;
  status: string;
  source: string;
  // Task 15: fulfillment mode + chosen pickup warehouse
  fulfillment?: string; // PICKUP | DELIVERY
  pickupWarehouseId?: string;
  pickupWarehouseName?: string;
  // serving warehouse routing + sales-team attribution
  warehouseId?: string;
  warehouseName?: string;
  salesPerson?: string;
  note?: string;
  confirmedAt?: string;
  nextDeliveryAt?: string;
  // warehouse-manager verification (N4) — stamped when the serving godown's
  // manager submits the per-line available / not-available check
  verifiedAt?: string | null;
  verifiedBy?: string;
  // ERP order PDF — document exported from the other ERP software, attached by the admin
  erpPdfUrl?: string;
  erpPdfName?: string;
  erpPdfAt?: string | null;
  createdAt: string;
}

export function discountPct(mrp: number, price: number): number {
  if (!mrp || mrp <= price) return 0;
  return Math.round(((mrp - price) / mrp) * 100);
}
