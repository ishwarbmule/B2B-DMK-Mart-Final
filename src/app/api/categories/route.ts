import { NextResponse } from "next/server";
import { db } from "@/lib/db";

/**
 * GET /api/categories — the top-level category tiles (Shop by Category).
 * Serves the real TopCategory tree with live product counts (the same source
 * /api/catalog uses for its tops rail) — the old query pointed at a `category`
 * model that does not exist and always 500'd.
 */
export async function GET() {
  try {
    const tops = await db.topCategory.findMany({
      orderBy: { sortOrder: "asc" },
      include: { _count: { select: { products: true } } },
    });
    return NextResponse.json({
      categories: tops.map((t) => ({
        id: t.id,
        name: t.name,
        emoji: t.emoji,
        image: t.image,
        color: t.color,
        sortOrder: t.sortOrder,
        productCount: t._count.products,
      })),
    });
  } catch (err) {
    console.error("GET /api/categories failed", err);
    return NextResponse.json({ error: "Failed to fetch categories" }, { status: 500 });
  }
}
