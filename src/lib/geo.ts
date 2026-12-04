/**
 * Task 15 — nearest-warehouse ranking from the buyer's profile location.
 * No GPS required: city match beats pincode-region match beats the rest.
 * Score 0 = same city · 1 = same pincode region (first 2 digits) · 2 = elsewhere.
 */
export interface RankableWarehouse {
  city?: string | null;
  address?: string | null;
  isDefault?: boolean;
  sortOrder?: number;
}

export function warehouseScore(wh: RankableWarehouse, city?: string | null, pincode?: string | null): number {
  const whCity = (wh.city || "").trim().toLowerCase();
  const cCity = (city || "").trim().toLowerCase();
  if (cCity && whCity && whCity === cCity) return 0;
  const pin = (pincode || "").replace(/\D/g, "");
  // address often ends with the pincode — try to read it from there
  const whPin = ((wh.address || "").match(/\b(\d{6})\b/) || [])[1] || "";
  if (pin.length === 6 && whPin.length === 6 && pin.slice(0, 2) === whPin.slice(0, 2)) return 1;
  return 2;
}

/** warehouses ordered nearest-first for a buyer (default warehouse wins ties) */
export function rankWarehouses<T extends RankableWarehouse>(whs: T[], city?: string | null, pincode?: string | null): T[] {
  return [...whs].sort((a, b) => {
    const sa = warehouseScore(a, city, pincode);
    const sb = warehouseScore(b, city, pincode);
    if (sa !== sb) return sa - sb;
    if (!!b.isDefault !== !!a.isDefault) return b.isDefault ? 1 : -1;
    return (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
  });
}

/** true when the buyer's profile location is close enough to badge "Nearest" */
export function isNearestForBuyer(wh: RankableWarehouse, city?: string | null, pincode?: string | null): boolean {
  return warehouseScore(wh, city, pincode) < 2;
}

/** ── ADMIN-CONFIGURED SERVICE AREAS ──────────────────────────────────────────────────
 *  Each warehouse carries nearbyCities (JSON string[] the admin edits in
 *  Warehouses). A customer whose profile city is in that list gets that
 *  godown AUTO-SELECTED as their default warehouse — the admin's explicit
 *  configuration beats every heuristic (hardcoded belts, name/pincode scores). */
export interface AreaWarehouse extends RankableWarehouse {
  id: string;
  nearbyCities?: string | null;
}

/** Parse a warehouse's nearbyCities JSON — [] on anything malformed. */
export function parseNearbyCities(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.map((c) => String(c).trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
}

/** normalise a location for matching: lowercase, single-spaced, parenthetical
 *  suffixes stripped — "Loni (Ahmednagar)" matches "loni", like beltOfLocation */
function normCity(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ").replace(/\s*\(.*\)\s*/g, "").trim();
}

/** The warehouse whose nearby-cities list contains the buyer's city
 *  (case-insensitive, paren-stripped; buyer values like "Pune, Wagholi" match
 *  when ANY comma/space-separated fragment is listed). undefined = no match. */
export function warehouseForNearbyCities<T extends AreaWarehouse>(whs: T[], city?: string | null): T | undefined {
  const c = normCity(city || "");
  if (!c) return undefined;
  const fragments = c.split(/[,;/·]+|\s+/).map(normCity).filter((t) => t.length > 2);
  let fragmentHit: T | undefined;
  for (const w of whs) {
    const cities = parseNearbyCities(w.nearbyCities).map(normCity);
    if (!cities.length) continue;
    if (cities.includes(c)) return w; // exact match — confident, wins at once
    if (!fragmentHit && fragments.length && fragments.some((f) => cities.includes(f))) fragmentHit = w;
  }
  return fragmentHit;
}

/** Buyer ranking WITH the admin service areas: an explicit nearby-cities match
 *  sorts before every heuristic score (used by /api/auth/me so the chooser
 *  badges the admin-configured godown as the buyer's home warehouse). */
export function rankWarehousesForBuyer<T extends AreaWarehouse>(whs: T[], city?: string | null, pincode?: string | null): T[] {
  const matchedId = warehouseForNearbyCities(whs, city)?.id;
  return [...whs].sort((a, b) => {
    const ma = a.id === matchedId ? 0 : 1;
    const mb = b.id === matchedId ? 0 : 1;
    if (ma !== mb) return ma - mb;
    const sa = warehouseScore(a, city, pincode);
    const sb = warehouseScore(b, city, pincode);
    if (sa !== sb) return sa - sb;
    if (!!b.isDefault !== !!a.isDefault) return b.isDefault ? 1 : -1;
    return (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
  });
}
