import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { customerFromReq } from "@/lib/customer-auth";

export const dynamic = "force-dynamic";

/**
 * Public company list — powers the mobile app's "Browse Companies" tab (and
 * any future company directory). Distinct companies that have at least one
 * active product, alphabetical, with per-company product counts AND each
 * company's logo when a Brand record matches it (brand = company on this
 * store — the admin's brand logos are Cloudinary rasters, so they render in
 * the native app image view; the local /companies/*.svg set is web-only).
 *
 * BRAND AUTHORITY — same rule as /api/catalog and /api/products: a logged-in
 * customer whose admin restricted their brand list (Customer.visibleBrands)
 * sees ONLY the companies that resolve to an allowed brand. Anonymous callers
 * keep the full directory. The app sends x-customer-token on every request,
 * so the Companies tab obeys the admin's per-customer brand allocation
 * exactly like the website's brand strip and catalog.
 */
export async function GET(req: NextRequest) {
  try {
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

    const [rows, brands] = await Promise.all([
      db.product.groupBy({
        by: ["company"],
        _count: { _all: true },
        where: { active: true, company: { not: "" } },
        orderBy: { company: "asc" },
      }),
      db.brand.findMany({
        where: { active: true },
        select: { id: true, name: true, slug: true, logo: true, erpNames: true },
      }),
    ]);

    // company → brand, matched on the normalised name, the slug, or any of
    // the brand's ERP company aliases ("DMK Polymers Pvt Ltd" vs "DMK Polymers"
    // resolve the same way the admin's brand sync already treats them).
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "").trim();
    const logoByKey = new Map<string, string>();
    const idByKey = new Map<string, string>();
    for (const b of brands) {
      if (b.name) idByKey.set(norm(b.name), b.id);
      if (b.slug) idByKey.set(norm(b.slug), b.id);
      try {
        const aliases = JSON.parse(b.erpNames || "[]") as unknown;
        if (Array.isArray(aliases)) {
          for (const a of aliases) if (typeof a === "string" && a.trim()) idByKey.set(norm(a), b.id);
        }
      } catch { /* malformed aliases — skip them */ }
      if (!b.logo) continue;
      if (b.name) logoByKey.set(norm(b.name), b.logo);
      if (b.slug) logoByKey.set(norm(b.slug), b.logo);
      try {
        const aliases = JSON.parse(b.erpNames || "[]") as unknown;
        if (Array.isArray(aliases)) {
          for (const a of aliases) if (typeof a === "string" && a.trim()) logoByKey.set(norm(a), b.logo);
        }
      } catch { /* malformed aliases — skip them */ }
    }

    let companies = rows.map((r) => ({
      name: r.company,
      count: r._count._all,
      logo: logoByKey.get(norm(r.company)) ?? "",
      brandId: idByKey.get(norm(r.company)) ?? "",
    }));

    // BRAND AUTHORITY filter — the admin's per-customer brand allocation:
    // a restricted buyer sees only companies that map to one of their brands.
    if (visibleBrandIds) {
      const allowed = new Set(visibleBrandIds);
      companies = companies.filter((c) => c.brandId && allowed.has(c.brandId));
    }

    const res = NextResponse.json({
      companies: companies.map(({ name, count, logo }) => ({ name, count, logo })),
    });
    // A restricted buyer's company list is PERSONAL (admin brand authority) —
    // never land it in the shared edge cache (same rule as /api/catalog).
    res.headers.set("Cache-Control", customerId ? "private, no-store" : "public, max-age=0, s-maxage=300, stale-while-revalidate=600");
    return res;
  } catch {
    // never 500 the app shell over a directory list — degrade to empty
    return NextResponse.json({ companies: [] as { name: string; count: number; logo: string }[] });
  }
}
