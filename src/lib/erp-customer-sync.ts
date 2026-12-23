/**
 * ERP B2B CUSTOMER SYNC — pull B2B customers from the Hostinger ERP database
 * (STRICTLY READ-ONLY) into the local `Customer` table with source="ERP".
 *
 * The admin picks which ERP `customerType` values count as B2B in the B2B
 * Customer Management module; this engine pages the ERP Customer table,
 * matches phones, upserts local rows and NEVER writes back to the ERP
 * (every query is a bound-parameter SELECT through erp-mysql's read-only pool).
 *
 * Mapping is stored in Setting `erp_map_customers`:
 *   { table, idCol, nameCol, firmCol, cityCol, stateCol, gstinCol, phoneCol,
 *     emailCol, addressCol, typeCol, tierCol, activeCol, updatedCol }
 *
 * Imported customers (source="ERP") log in with login ID = mobile and
 * password = 123456 once APPROVED (approval assigns the start password and
 * mustChangePassword → the mandatory "set your new password" popup opens on
 * first login). They can also sign in via WhatsApp/SMS OTP like WEB buyers.
 */
import { createHash, randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { getSetting, setSetting, logSyncEvent } from "@/lib/settings";
import { listErpTables, describeErpTable, fetchErpPage, assertIdentifier } from "@/lib/erp-mysql";
import { DEFAULT_START_PASSWORD, shaPassword } from "@/lib/customer-credentials";

const KEY_CUSTOMERS = "erp_map_customers";
/** One-time guard — the legacy ERP-login fix below must never run twice,
 *  or it would clobber passwords customers chose AFTER this policy shipped. */
const KEY_LOGIN_POLICY_FIX = "erp_login_policy_fix_v1";

export interface CustomerMapping {
  table: string;
  idCol: string;
  nameCol: string;
  firmCol?: string;
  cityCol?: string;
  stateCol?: string;
  gstinCol?: string;
  phoneCol?: string;
  emailCol?: string;
  addressCol?: string;
  typeCol?: string;
  tierCol?: string;
  activeCol?: string;
  updatedCol?: string;
}

const ALL_COLS: Array<{ key: keyof CustomerMapping; label: string; candidates: RegExp[] }> = [
  { key: "idCol", label: "Customer ID", candidates: [/^id$/i, /customerid/i, /partyid/i] },
  { key: "nameCol", label: "Party / customer name", candidates: [/partyname/i, /customername/i, /^name$/i] },
  { key: "firmCol", label: "Firm / shop name", candidates: [/firmname/i, /shopname/i, /company/i, /business/i] },
  { key: "phoneCol", label: "Phone", candidates: [/phone/i, /mobile/i, /contact/i, /whatsapp/i] },
  { key: "emailCol", label: "Email", candidates: [/email/i] },
  { key: "gstinCol", label: "GSTIN", candidates: [/gstin/i, /gst_?no/i, /taxid/i] },
  { key: "addressCol", label: "Address", candidates: [/address/i, /add1/i, /location/i] },
  { key: "cityCol", label: "City", candidates: [/^city$/i, /town/i, /cityname/i] },
  { key: "stateCol", label: "State", candidates: [/state/i] },
  { key: "typeCol", label: "Customer type (B2B flag)", candidates: [/customer_?type/i, /party_?type/i, /^type$/i, /category/i] },
  { key: "tierCol", label: "Tier / slab", candidates: [/tier/i, /slab/i, /class/i] },
  { key: "activeCol", label: "Active flag", candidates: [/isactive/i, /^active$/i, /status/i] },
  { key: "updatedCol", label: "Last updated", candidates: [/updated/i, /modified/i, /lastchange/i] },
];

export async function getCustomerMapping(): Promise<CustomerMapping | null> {
  const raw = await getSetting(KEY_CUSTOMERS, "");
  if (!raw) return null;
  try { return JSON.parse(raw) as CustomerMapping; } catch { return null; }
}

export async function saveCustomerMapping(m: CustomerMapping): Promise<void> {
  assertIdentifier(m.table);
  assertIdentifier(m.idCol);
  assertIdentifier(m.nameCol);
  for (const c of [m.firmCol, m.cityCol, m.stateCol, m.gstinCol, m.phoneCol, m.emailCol, m.addressCol, m.typeCol, m.tierCol, m.activeCol, m.updatedCol]) {
    if (c) assertIdentifier(c);
  }
  await setSetting(KEY_CUSTOMERS, JSON.stringify(m));
}

/** Suggest a customer table + column mapping. Returns null when nothing looks like customers. */
export async function autoDetectCustomerMapping(): Promise<{ mapping: CustomerMapping | null; tables: { name: string; rows: number | null }[] }> {
  const tables = await listErpTables();
  const preferred = tables.find((t) => /^customer$/i.test(t.name))
    ?? tables.find((t) => /customer/i.test(t.name) && !/receipt|ledger|type|group|category/i.test(t.name))
    ?? tables.find((t) => /party|acct|account/i.test(t.name) && !/receipt|ledger|group|category/i.test(t.name));
  if (!preferred) return { mapping: null, tables };

  const cols = await describeErpTable(preferred.name);
  const mapping: CustomerMapping = { table: preferred.name, idCol: "", nameCol: "" };
  for (const spec of ALL_COLS) {
    const hit = cols.find((c) => spec.candidates.some((re) => re.test(c.field)));
    if (hit) (mapping[spec.key] as string) = hit.field;
  }
  if (!mapping.idCol) mapping.idCol = cols[0]?.field ?? "";
  if (!mapping.nameCol) mapping.nameCol = cols[1]?.field ?? cols[0]?.field ?? "";
  return { mapping, tables };
}

/** Distinct values of the type column — the admin ticks which ones are B2B. */
export async function listCustomerTypeValues(m: CustomerMapping): Promise<string[]> {
  if (!m.typeCol) return [];
  const t = assertIdentifier(m.table);
  const c = assertIdentifier(m.typeCol);
  const { erpQuery } = await import("@/lib/erp-mysql");
  const rows = await erpQuery(`SELECT DISTINCT \`${c}\` AS v FROM \`${t}\` ORDER BY v LIMIT 50`);
  return rows.map((r) => String(r.v ?? "").trim()).filter(Boolean);
}

export async function previewErpCustomers(m: CustomerMapping, page = 1, q = ""): Promise<{ rows: Record<string, unknown>[]; total: number }> {
  const { countErpTable } = await import("@/lib/erp-mysql");
  const cols = [m.idCol, m.nameCol, m.firmCol, m.phoneCol, m.emailCol, m.gstinCol, m.addressCol, m.cityCol, m.stateCol, m.typeCol, m.tierCol, m.activeCol, m.updatedCol].filter(Boolean) as string[];
  const rows = await fetchErpPage(m.table, [...new Set(cols)], {
    limit: 10,
    offset: (Math.max(1, page) - 1) * 10,
    searchCol: q ? (m.nameCol || m.firmCol || m.phoneCol || m.idCol) : undefined,
    search: q || undefined,
  });
  const total = await countErpTable(m.table);
  return { rows, total };
}

/** "tier1".."tier5" passes through (also "tier4Retailer" style ERP values);
 *  A/PLATINUM→1, B/GOLD→2, C/SILVER→3, D→4; unknown → tier4 */
function mapErpTier(v: string): string {
  const s = (v || "").trim().toLowerCase();
  const direct = s.match(/^tier\s*([1-5])/);
  if (direct) return `tier${direct[1]}`;
  if (/plat(inum)?|^a$|premium/.test(s)) return "tier1";
  if (/gold|^b$|diamond/.test(s)) return "tier2";
  if (/silver|^c$/.test(s)) return "tier3";
  if (/^d$|bronze|regular/.test(s)) return "tier4";
  return "tier4";
}

/** digits-only 10-digit India number, or "" */
function toPhone(v: unknown): string {
  const digits = String(v ?? "").replace(/\D/g, "");
  const trimmed = digits.length > 10 && digits.startsWith("91") ? digits.slice(-10) : digits;
  return trimmed.length === 10 && /^[6-9]/.test(trimmed) ? trimmed : "";
}

const str = (v: unknown, max = 200): string => String(v ?? "").trim().slice(0, max);

export interface CustomerSyncResult {
  seen: number;
  created: number;
  updated: number;
  skippedNoPhone: number;
  skippedUnchanged: number;
  conflicts: { phone: string; name: string; reason: string }[];
  errors: string[];
  b2bTypes: string[];
  importStatus: string;
}

/**
 * ONE-TIME bootstrap for the login-on-approval policy.
 *
 * ERP customers imported BEFORE this policy shipped carry an unguessable random
 * password hash and mustChangePassword=false — they could never sign in (login
 * used to be WEB-only), so NONE of them has ever chosen a password: flipping
 * them to the shared start password (123456 + forced-change popup) is safe
 * exactly once, guarded by a Setting flag. After this, the policy respects any
 * password a customer chooses on their own (needsStartPassword keeps it).
 */
async function legacyLoginPolicyFix(): Promise<number> {
  const done = await getSetting(KEY_LOGIN_POLICY_FIX, "");
  if (done) return 0;
  const r = await db.customer.updateMany({
    where: { source: "ERP", mustChangePassword: false },
    data: { password: shaPassword(DEFAULT_START_PASSWORD), mustChangePassword: true },
  });
  await setSetting(KEY_LOGIN_POLICY_FIX, `fixed ${r.count} @ ${new Date().toISOString()}`).catch(() => {});
  return r.count;
}

/**
 * Pull ALL ERP customers whose typeCol value is in `types` (the B2B list the
 * admin ticked) and upsert them locally with source="ERP". ERP stays read-only.
 */
export async function syncErpCustomers(opts: {
  types: string[];
  /** local status for NEW imports: PENDING (default, admin approves) | APPROVED */
  importStatus?: string;
  onProgress?: (line: string) => void;
}): Promise<CustomerSyncResult> {
  const m = await getCustomerMapping();
  if (!m || !m.table || !m.idCol || !m.nameCol) throw new Error("Customer mapping missing — run Detect first");
  const types = (opts.types || []).map((t) => String(t).trim()).filter(Boolean);
  if (types.length === 0) throw new Error("Pick at least one B2B customer type");
  const importStatus = opts.importStatus === "APPROVED" ? "APPROVED" : "PENDING";
  const legacyFixed = await legacyLoginPolicyFix().catch(() => 0);

  const result: CustomerSyncResult = {
    seen: 0, created: 0, updated: 0, skippedNoPhone: 0, skippedUnchanged: 0,
    conflicts: [], errors: [], b2bTypes: types, importStatus,
  };
  if (legacyFixed > 0) opts.onProgress?.(`Login policy fix: ${legacyFixed} ERP accounts now start with password 123456`);

  const cols = [m.idCol, m.nameCol, m.firmCol, m.phoneCol, m.emailCol, m.gstinCol, m.addressCol, m.cityCol, m.stateCol, m.typeCol, m.tierCol, m.activeCol, m.updatedCol].filter(Boolean) as string[];
  const typeCol = m.typeCol ? assertIdentifier(m.typeCol) : "";
  const PAGE = 300;
  const MAX_PAGES = 60;

  for (let page = 0; page < MAX_PAGES; page++) {
    // bound-parameter WHERE — ERP stays strictly read-only
    const extraWhere = typeCol ? `\`${typeCol}\` IN (${types.map(() => "?").join(",")})` : "";
    const rows = await fetchErpPage(m.table, [...new Set(cols)], {
      limit: PAGE,
      offset: page * PAGE,
      extraWhere,
      extraParams: typeCol ? types : undefined,
    });
    if (rows.length === 0) break;
    opts.onProgress?.(`ERP page ${page + 1}: ${rows.length} customers`);
    for (const r of rows) {
      result.seen += 1;
      try {
        const erpId = str(r[m.idCol], 190);
        const name = str(r[m.nameCol], 120) || `ERP Customer ${erpId}`;
        const phone = toPhone(r[m.phoneCol ?? ""]);
        if (!erpId) { result.errors.push("row without id — skipped"); continue; }
        if (!phone) { result.skippedNoPhone += 1; continue; }

        const erpType = m.typeCol ? str(r[m.typeCol], 80) : "";
        const isActive = m.activeCol ? ![0, "0", false, "false", "no", "NO"].includes(r[m.activeCol] as never) : true;
        const erpUpdated = m.updatedCol && r[m.updatedCol] ? new Date(r[m.updatedCol] as string) : null;

        const existingByErp = await db.customer.findFirst({ where: { source: "ERP", erpId }, select: { id: true, erpSyncedAt: true, status: true } });
        const existingByPhone = await db.customer.findFirst({ where: { phone }, select: { id: true, source: true, erpId: true } });

        const payload = {
          name,
          shopName: m.firmCol ? str(r[m.firmCol], 160) : "",
          email: m.emailCol ? str(r[m.emailCol], 190) : "",
          gstin: m.gstinCol ? str(r[m.gstinCol], 20) : "",
          address: m.addressCol ? str(r[m.addressCol], 500) : "",
          city: m.cityCol ? str(r[m.cityCol], 80) : "",
          erpType,
          erpSyncedAt: new Date(),
        };

        if (existingByErp) {
          if (erpUpdated && existingByErp.erpSyncedAt && erpUpdated <= existingByErp.erpSyncedAt) {
            result.skippedUnchanged += 1;
            continue;
          }
          await db.customer.update({
            where: { id: existingByErp.id },
            data: {
              ...payload,
              phone, // ERP may correct a wrong number — phone is unique & this row is ours
              // ERP says inactive → suspend locally (admin can re-approve; next sync re-suspends while ERP keeps it inactive)
              ...(isActive ? {} : { status: "SUSPENDED" }),
            },
          });
          result.updated += 1;
          continue;
        }

        if (existingByPhone) {
          if (existingByPhone.source === "ERP") {
            // same ERP customer re-keyed in the source (id changed) — keep the local row, refresh it
            await db.customer.update({ where: { id: existingByPhone.id }, data: { ...payload, erpId, ...(isActive ? {} : { status: "SUSPENDED" }) } });
            result.updated += 1;
            continue;
          }
          result.conflicts.push({ phone, name, reason: `phone already used by a ${existingByPhone.source} customer` });
          continue;
        }

        await db.customer.create({
          data: {
            phone,
            name,
            ...payload,
            status: isActive ? importStatus : "SUSPENDED",
            source: "ERP",
            erpId,
            // LOGIN-ON-APPROVAL POLICY — every ERP import carries the forced-change
            // flag: auto-approved imports (importStatus APPROVED) start with password
            // 123456 right away; PENDING imports keep an unguessable password until
            // the admin approves them (approval swaps in 123456 via ensureStartPassword).
            // In both cases the customer sets their OWN password at first login.
            ...(isActive && importStatus === "APPROVED"
              ? { password: shaPassword(DEFAULT_START_PASSWORD) }
              : { password: createHash("sha256").update(`erp-${randomUUID()}`).digest("hex") }),
            mustChangePassword: true,
            createdBy: "ERP",
            tier: mapErpTier(m.tierCol ? str(r[m.tierCol], 40) : ""),
          },
        });
        result.created += 1;
      } catch (e) {
        result.errors.push(`${str(r[m.nameCol], 40)}: ${e instanceof Error ? e.message.slice(0, 140) : "row failed"}`);
      }
    }
    if (rows.length < PAGE) break;
  }

  await logSyncEvent({
    direction: "ERP_TO_SITE",
    action: "ERP_CUSTOMER_SYNC",
    status: result.errors.length ? "PARTIAL" : "OK",
    message: `B2B customers: seen ${result.seen}, created ${result.created}, updated ${result.updated}, no-phone ${result.skippedNoPhone}, unchanged ${result.skippedUnchanged}, conflicts ${result.conflicts.length}, errors ${result.errors.length}`,
    created: result.created,
    updated: result.updated,
    skipped: result.skippedNoPhone + result.skippedUnchanged,
  }).catch(() => { /* logging must not fail the sync */ });

  return result;
}

/** quick counts for the B2B module header */
export async function erpCustomerCounts(): Promise<{ local: number; pending: number; approved: number; suspended: number }> {
  const [local, pending, approved, suspended] = await Promise.all([
    db.customer.count({ where: { source: "ERP" } }),
    db.customer.count({ where: { source: "ERP", status: "PENDING" } }),
    db.customer.count({ where: { source: "ERP", status: "APPROVED" } }),
    db.customer.count({ where: { source: "ERP", status: "SUSPENDED" } }),
  ]);
  return { local, pending, approved, suspended };
}
