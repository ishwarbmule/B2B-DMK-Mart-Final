import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Public company list — powers the mobile app's "Browse Companies" tab (and
 * any future company directory). Distinct companies that have at least one
 * active product, alphabetical, with per-company product counts AND each
 * company's logo when a Brand record matches it (brand = company on this
 * store — the admin's brand logos are Cloudinary rasters, so they render in
 * the native app image view; the local /companies/*.svg set is web-only).
 */
export async function GET() {
  try {
    const [rows, brands] = await Promise.all([
      db.product.groupBy({
        by: ["company"],
        _count: { _all: true },
        where: { active: true, company: { not: "" } },
        orderBy: { company: "asc" },
      }),
      db.brand.findMany({
        where: { active: true },
        select: { name: true, slug: true, logo: true, erpNames: true },
      }),
    ]);

    // company → brand logo, matched on the normalised name, the slug, or any of
    // the brand's ERP company aliases ("DMK Polymers Pvt Ltd" vs "DMK Polymers"
    // resolve the same way the admin's brand sync already treats them).
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "").trim();
    const byKey = new Map<string, string>();
    for (const b of brands) {
      if (!b.logo) continue;
      if (b.name) byKey.set(norm(b.name), b.logo);
      if (b.slug) byKey.set(norm(b.slug), b.logo);
      try {
        const aliases = JSON.parse(b.erpNames || "[]") as unknown;
        if (Array.isArray(aliases)) {
          for (const a of aliases) if (typeof a === "string" && a.trim()) byKey.set(norm(a), b.logo);
        }
      } catch { /* malformed aliases — skip them */ }
    }

    return NextResponse.json(
      {
        companies: rows.map((r) => ({
          name: r.company,
          count: r._count._all,
          logo: byKey.get(norm(r.company)) ?? "",
        })),
      },
      { headers: { "cache-control": "public, max-age=0, s-maxage=300, stale-while-revalidate=600" } },
    );
  } catch {
    // never 500 the app shell over a directory list — degrade to empty
    return NextResponse.json({ companies: [] as { name: string; count: number; logo: string }[] });
  }
}
