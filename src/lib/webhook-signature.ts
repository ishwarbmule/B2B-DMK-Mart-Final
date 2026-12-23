/**
 * webhook-signature.ts — PURE HMAC verification for ERP → B2B webhooks.
 *
 * ERP signs the RAW request body with HMAC SHA256 over the shared secret and
 * sends it in X-ERP-Signature. Both the bare hex form and the "sha256=<hex>"
 * prefix are accepted (documented ERP format + the common convention).
 * Verification is constant-time; a missing/unconfigured secret fails CLOSED.
 */

import { createHmac, timingSafeEqual } from "crypto";

export function signErpPayload(rawBody: string, secret: string): string {
  return createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

export function verifyErpSignature(rawBody: string, secret: string, signatureHeader: string | null | undefined): boolean {
  if (!secret || !signatureHeader) return false;
  const given = signatureHeader.trim().replace(/^sha256=/i, "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(given)) return false;
  const expected = signErpPayload(rawBody, secret);
  const a = Buffer.from(given, "hex");
  const b = Buffer.from(expected, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}
