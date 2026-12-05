/** GET /api/catalog — storefront bootstrap: brands, nav tree, sliders, ads, settings, active offer, home coupons, footer pages.
 *  Brand authority: a logged-in customer whose admin restricted their brand list gets ONLY those brands here
 *  (header menus, brands page, brand rails) — the product lists are filtered separately in /api/products. */
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { customerFromReq } from "@/lib/customer-auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const now = new Date();
  // buyer brand authority ("[]" or missing column = every brand)
  let visibleBrandIds: string[] | null = null;
  const customerId = customerFromReq(req);
  if (customerId) {
    try {
      const c = await db.customer.findUnique({ where: { id: customerId }, select: { visibleBrands: true } });
      const parsed: unknown = c ? JSON.parse(c.visibleBrands || "[]") : [];
      if (Array.isArray(parsed)) {
        const ids = parsed.filter((v): v is string => typeof v === "string" && v.length > 0);
        if (ids.length > 0) visibleBrandIds = ids;
      }
    } catch { /* pre-schema-sync window → unrestricted */ }
  }
  const [tops, brandsRaw, sliders, ads, settingsRaw, activeOffer, homeCoupons, pages, topCounts, approvedStores, warehouses, salespersons] = await Promise.all([
    db.topCategory.findMany({
      orderBy: { sortOrder: "asc" },
      include: { mids: { orderBy: { name: "asc" }, include: { ends: { orderBy: { name: "asc" } } } } },
    }),
    db.brand.findMany({
      where: { active: true, ...(visibleBrandIds ? { id: { in: visibleBrandIds } } : {}) },
      orderBy: [{ isFeatured: "desc" }, { sortOrder: "asc" }],
      include: { _count: { select: { products: { where: { active: true } } } } },
    }),
    db.slider.findMany({ where: { active: true }, orderBy: { sortOrder: "asc" } }),
    db.ad.findMany({ where: { active: true }, orderBy: { sortOrder: "asc" }, include: { brand: { select: { name: true, slug: true } } } }),
    db.setting.findMany(),
    db.offer.findFirst({
      where: { active: true, heroSlot: true, startAt: { lte: now }, endAt: { gte: now } },
      orderBy: { createdAt: "desc" },
    }),
    db.coupon.findMany({
      where: { active: true, showOnHome: true, startAt: { lte: now }, endAt: { gte: now } },
      orderBy: { createdAt: "desc" },
      take: 4,
    }),
    db.page.findMany({ where: { active: true, inFooter: true }, orderBy: { sortOrder: "asc" }, select: { slug: true, title: true, type: true } }),
    db.product.groupBy({ by: ["topId"], _count: { _all: true }, where: { active: true } }),
    db.store.count({ where: { status: "APPROVED" } }),
    // storefront filter: warehouse-wise products (mandatory filter) + salesman dropdown in the cart
    db.warehouse.findMany({
      where: { active: true },
      orderBy: [{ isDefault: "desc" }, { sortOrder: "asc" }],
      select: { id: true, name: true, city: true, image: true, isDefault: true },
    }),
    db.salesPerson.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);

  const settings: Record<string, string> = {};
  for (const s of settingsRaw) settings[s.key] = s.value;

  const countByTop = new Map(topCounts.map((r) => [r.topId, r._count._all]));
  const topsWithCounts = tops.map((t) => ({ ...t, productCount: countByTop.get(t.id) ?? 0 }));

  const stats = {
    products: topCounts.reduce((acc, r) => acc + r._count._all, 0),
    stores: approvedStores,
    brands: brandsRaw.length,
  };

  const res = NextResponse.json({
    tops: topsWithCounts,
    brands: brandsRaw,
    sliders,
    ads,
    settings,
    stats,
    activeOffer: activeOffer ?? null,
    homeCoupons,
    footerPages: pages,
    warehouses,
    salespersons,
  });
  // Short edge cache ONLY for anonymous callers (login page bootstrap). A logged-in
  // customer's brand list is PERSONAL (admin brand authority) — their responses must
  // never land in the shared edge cache, or one buyer could see another's brands.
  res.headers.set("Cache-Control", customerId ? "private, no-store" : "public, s-maxage=15");
  return res;
}
