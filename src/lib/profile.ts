/**
 * PROFILE COMPLETION — the owner rule: no customer buys anything until their
 * profile is fully completed. Required: identity (name, shopName, email, GSTIN),
 * store location (address, city, pincode + a dropped map pin) and at least one
 * store photo. Used by the account page checklist, the cart/checkout gates and
 * the authoritative check inside POST /api/orders.
 *
 * ERP-imported customers go through the exact same gate — they complete their
 * profile after their first OTP login.
 */

export interface ProfileLike {
  name?: string | null;
  shopName?: string | null;
  email?: string | null;
  gstin?: string | null;
  address?: string | null;
  city?: string | null;
  pincode?: string | null;
  lat?: number | null;
  lng?: number | null;
  storePhotos?: string | string[] | null;
}

export interface MissingField {
  key: string;
  label: string;
}

/** photos JSON (string column) → array */
function photoArray(storePhotos: ProfileLike["storePhotos"]): string[] {
  if (Array.isArray(storePhotos)) return storePhotos.filter(Boolean);
  if (typeof storePhotos === "string" && storePhotos.trim()) {
    try {
      const parsed = JSON.parse(storePhotos);
      return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
    } catch {
      return [];
    }
  }
  return [];
}

const ok = (v: string | null | undefined, min: number) => Boolean((v ?? "").trim().length >= min);
const isEmail = (v: string | null | undefined) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((v ?? "").trim());

/** Every missing profile field, in display order. Empty list = profile complete. */
export function missingProfileFields(c: ProfileLike | null | undefined): MissingField[] {
  if (!c) return [];
  const missing: MissingField[] = [];
  if (!ok(c.name, 2)) missing.push({ key: "name", label: "Owner name" });
  if (!ok(c.shopName, 2)) missing.push({ key: "shopName", label: "Shop / firm name" });
  if (!isEmail(c.email)) missing.push({ key: "email", label: "Email address" });
  if (!ok(c.gstin, 5)) missing.push({ key: "gstin", label: "GSTIN" });
  if (!ok(c.address, 6)) missing.push({ key: "address", label: "Shop address" });
  if (!ok(c.city, 2)) missing.push({ key: "city", label: "City" });
  if (!/^\d{6}$/.test((c.pincode ?? "").trim())) missing.push({ key: "pincode", label: "6-digit pincode" });
  // STORE LOCATION — the dropped map pin (signup pin, GPS pin or customer re-pin)
  if (typeof c.lat !== "number" || typeof c.lng !== "number") missing.push({ key: "location", label: "Store location pin" });
  // STORE PHOTOS — at least one real photo of the shop
  if (photoArray(c.storePhotos).length === 0) missing.push({ key: "photos", label: "At least 1 store photo" });
  return missing;
}

export function isProfileComplete(c: ProfileLike | null | undefined): boolean {
  return missingProfileFields(c).length === 0;
}

/** 0–100 completion percent for progress bars / admin chips. */
export function profilePercent(c: ProfileLike | null | undefined): number {
  const total = 9; // name, shopName, email, gstin, address, city, pincode, location, photos
  return Math.round(((total - missingProfileFields(c).length) / total) * 100);
}

/** human list for toasts / API errors */
export function missingProfileLabels(c: ProfileLike | null | undefined): string[] {
  return missingProfileFields(c).map((m) => m.label);
}
