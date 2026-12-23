/**
 * customer-credentials.ts — the "approved customer starts simple" password policy.
 *
 * When the admin approves a buyer (Approvals module, or B2B Customers → ERP
 * import board) the account becomes loginable with:
 *   • login ID = the customer's mobile number (the login form already takes it)
 *   • password = 123456 (DEFAULT_START_PASSWORD)
 *   • mustChangePassword = true → the mandatory "Set your new password" popup
 *     opens right after their first login (StoreChrome → ForcePasswordDialog)
 *     and cannot be dismissed until they choose their own.
 *
 * A customer who already chose their own password (password set AND
 * mustChangePassword false) is NEVER reset — re-approvals and re-syncs keep
 * real passwords. Migrated old-site accounts (demo 1234) and ERP accounts
 * (random unguessable hash) both flow through here on approval.
 */
import { createHash } from "crypto";
import { db } from "@/lib/db";

export const DEFAULT_START_PASSWORD = "123456";

export const shaPassword = (s: string) => createHash("sha256").update(s).digest("hex");

/** Pure policy: does this account still need the shared start password? */
export function needsStartPassword(c: { password: string; mustChangePassword: boolean }): boolean {
  return !c.password || c.mustChangePassword;
}

/** Assign the start password when the account has no self-chosen one.
 *  Returns true when the default was assigned, false when kept/skipped. */
export async function ensureStartPassword(customerId: string): Promise<boolean> {
  const c = await db.customer.findUnique({
    where: { id: customerId },
    select: { password: true, mustChangePassword: true },
  });
  if (!c || !needsStartPassword(c)) return false;
  await db.customer.update({
    where: { id: customerId },
    data: { password: shaPassword(DEFAULT_START_PASSWORD), mustChangePassword: true },
  });
  return true;
}
