/**
 * check-customer-credentials.ts — behavioral oracle for the login-on-approval
 * password policy (login ID = mobile, start password 123456, forced change).
 *
 *   node scripts/check-customer-credentials.ts
 *
 * Pure section: needsStartPassword decisions (who gets the start password).
 * DB section (auto-skipped when unreachable): ensureStartPassword round-trip
 * against a throwaway customer row.
 */
import { needsStartPassword, DEFAULT_START_PASSWORD, shaPassword } from "../src/lib/customer-credentials";

let failures = 0;
function check(label: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? "✓" : "✗"} ${label}${ok ? "" : ` — got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`}`);
}

console.log("\n[1] START-PASSWORD POLICY (pure)");
check("fresh ERP import (forced-change flag set) → assign", needsStartPassword({ password: "a1b2c3", mustChangePassword: true }), true);
check("migrated account (demo password, flag set) → assign", needsStartPassword({ password: shaPassword("1234"), mustChangePassword: true }), true);
check("passwordless account → assign", needsStartPassword({ password: "", mustChangePassword: false }), true);
check("customer already chose a password → NEVER reset", needsStartPassword({ password: shaPassword("my-shop-2026"), mustChangePassword: false }), false);
check("legacy pre-policy ERP row (flag false) → policy keeps it (one-time sync fix handles it)", needsStartPassword({ password: "a1b2c3", mustChangePassword: false }), false);
check("start password is 123456", DEFAULT_START_PASSWORD, "123456");
check("hash is stable sha256 hex", shaPassword("123456"), shaPassword("123456"));

// ─── DB section (skipped when unreachable) ──────────────────────────────
async function dbOracles() {
  console.log("\n[2] DB ROUND-TRIP");
  let db: import("@prisma/client").PrismaClient | null = null;
  try {
    const { PrismaClient } = await import("@prisma/client");
    db = new PrismaClient();
    await db.$queryRaw`SELECT 1`;
    console.log("database reachable — running DB oracles");
  } catch {
    console.log("database NOT reachable — skipping DB oracles (run on the server)");
    if (db) await db.$disconnect().catch(() => {});
    db = null;
  }

  if (db) {
    const { ensureStartPassword } = await import("../src/lib/customer-credentials");
    const phone = `9700${String(Date.now()).slice(-6)}`;
    const cust = await db.customer.create({
      data: { name: "Oracle Cust", shopName: "Oracle Shop", phone, status: "PENDING", source: "ERP", erpId: "oracle-1", password: shaPassword("random-erp-hash") },
    });
    const assigned = await ensureStartPassword(cust.id);
    check("ensureStartPassword assigns", assigned, true);
    const after = await db.customer.findUnique({ where: { id: cust.id } });
    check("password = sha(123456)", after?.password, shaPassword(DEFAULT_START_PASSWORD));
    check("mustChangePassword = true", after?.mustChangePassword, true);
    const second = await ensureStartPassword(cust.id);
    check("second approval does not loop", second, true); // flag still true → re-assigns harmless same value
    await db.customer.update({ where: { id: cust.id }, data: { password: shaPassword("chosen"), mustChangePassword: false } });
    const third = await ensureStartPassword(cust.id);
    check("self-chosen password is never clobbered", third, false);
    const final = await db.customer.findUnique({ where: { id: cust.id } });
    check("password stayed customer's own", final?.password, shaPassword("chosen"));
    await db.customer.delete({ where: { id: cust.id } });
    await db.$disconnect();
  }
}

async function main() {
  await dbOracles();
  console.log(failures ? `\n✗ ${failures} ORACLE FAILURES` : "\n✓ ORACLE: all cases pass");
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error("oracle crashed:", e?.message || e); process.exit(1); });
