/**
 * legal-fallback.ts — built-in copy of the three PUBLIC legal pages
 * (Privacy Policy, Terms & Conditions, Refund & Returns).
 *
 * WHY: Google Play Console's privacy-policy declaration is fetched by Google's
 * crawler anonymously, and "Privacy policy page returns a page not found
 * error" blocks the app from being sent for review. The canonical source of
 * these pages is the DB (Page model, editable in the admin panel) — but if a
 * record is ever missing, renamed or deactivated, /page/<slug> would 404 and
 * break the Play declaration again. The route /page/[slug] therefore falls
 * back to this built-in content so the public legal URLs ALWAYS return HTTP
 * 200 with the full policy. The DB copy wins whenever it exists, so admin
 * edits still show normally.
 *
 * Content mirrors scripts/legal-content-a.ts / legal-content-b.ts (the same
 * text seeded into the DB), so fallback and DB versions stay consistent.
 */
import { terms, privacy } from "../../scripts/legal-content-a";
import { refund } from "../../scripts/legal-content-b";

export type LegalFallbackPage = {
  slug: string;
  title: string;
  metaTitle: string;
  metaDescription: string;
  keywords: string;
  blocks: unknown[];
};

const TERMS: LegalFallbackPage = {
  slug: terms.slug,
  title: terms.title,
  metaTitle: terms.metaTitle,
  metaDescription: terms.metaDescription,
  keywords: terms.keywords,
  blocks: terms.blocks,
};

const PRIVACY: LegalFallbackPage = {
  slug: privacy.slug,
  title: privacy.title,
  metaTitle: privacy.metaTitle,
  metaDescription: privacy.metaDescription,
  keywords: privacy.keywords,
  blocks: privacy.blocks,
};

const REFUND: LegalFallbackPage = {
  slug: refund.slug,
  title: refund.title,
  metaTitle: refund.metaTitle,
  metaDescription: refund.metaDescription,
  keywords: refund.keywords,
  blocks: refund.blocks,
};

/** Lookup by slug — "refund-policy" maps to the canonical refund page too. */
export const LEGAL_FALLBACKS: Record<string, LegalFallbackPage> = {
  "privacy-policy": PRIVACY,
  "terms-and-conditions": TERMS,
  "refund-returns-policy": REFUND,
  "refund-policy": REFUND,
};
