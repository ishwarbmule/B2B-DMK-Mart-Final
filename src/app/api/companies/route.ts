import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Public company list — powers the mobile app's "Browse Companies" tab (and
 * any future company directory). Distinct companies that have at least one
 * active product, alphabetical, with per-company product counts.
 */
export async function GET() {
  try {
    const rows = await db.product.groupBy({
      by: ["company"],
      _count: { _all: true },
      where: { active: true, company: { not: "" } },
      orderBy: { company: "asc" },
    });
    return NextResponse.json(
      { companies: rows.map((r) => ({ name: r.company, count: r._count._all })) },
      { headers: { "cache-control": "public, max-age=0, s-maxage=300, stale-while-revalidate=600" } },
    );
  } catch {
    // never 500 the app shell over a directory list — degrade to empty
    return NextResponse.json({ companies: [] as { name: string; count: number }[] });
  }
}
