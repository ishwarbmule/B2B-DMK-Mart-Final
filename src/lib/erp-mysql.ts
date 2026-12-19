/**
 * ERP MySQL direct connector — the owner shares the ERP database over the
 * network (remote MySQL feature). This module is the ONLY place that talks to it.
 *
 * STRICT RULE (owner's requirement): the ERP database is NEVER modified by this
 * website. Stocks, prices, orders — everything on the ERP side changes only
 * inside the ERP software itself. The website:
 *   - only ever SELECT / SHOW / DESCRIBE / EXPLAIN (assertReadOnly),
 *   - never allows stacked statements (multipleStatements OFF),
 *   - validates every identifier (assertIdentifier),
 *   - pushes nothing back. Website orders live in Neon; the owner's team enters
 *     them in the ERP software, ERP stock reduces there, the next sync reads it.
 *
 * Credentials: env ERP_MYSQL_* first (Vercel), Setting table fallback
 * (erp_db_host/port/user/password/name — Admin → ERP Data form, masked).
 */
import mysql from "mysql2/promise";
import { db } from "@/lib/db";

// ───────── connection config ─────────

export type ErpConn = { host: string; port: number; user: string; password: string; database: string };

/** Resolve ERP MySQL credentials: env vars win, Setting table is the fallback. */
export async function erpConn(): Promise<ErpConn | null> {
  const envHost = process.env.ERP_MYSQL_HOST;
  const envUser = process.env.ERP_MYSQL_USER;
  const envDb = process.env.ERP_MYSQL_DATABASE;
  if (envHost && envUser && envDb) {
    return {
      host: envHost,
      port: Number(process.env.ERP_MYSQL_PORT || 3306),
      user: envUser,
      password: process.env.ERP_MYSQL_PASSWORD || "",
      database: envDb,
    };
  }
  const keys = ["erp_db_host", "erp_db_port", "erp_db_user", "erp_db_password", "erp_db_name"];
  const rows = await db.setting.findMany({ where: { key: { in: keys } } });
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const host = map.get("erp_db_host");
  const user = map.get("erp_db_user");
  const database = map.get("erp_db_name");
  if (!host || !user || !database) return null;
  return {
    host,
    port: Number(map.get("erp_db_port") || 3306),
    user,
    password: map.get("erp_db_password") || "",
    database,
  };
}

let pool: mysql.Pool | null = null;
let poolKey = "";

/** Pooled ERP connection — recreated automatically when credentials change. */
export async function erpPool(): Promise<mysql.Pool> {
  const conn = await erpConn();
  if (!conn) throw new Error("ERP MySQL not configured — paste credentials in Admin → ERP Data");
  const key = `${conn.host}:${conn.port}/${conn.database}|${conn.user}`;
  if (pool && poolKey === key) return pool;
  if (pool) await pool.end().catch(() => { /* ignore */ });
  pool = mysql.createPool({
    host: conn.host,
    port: conn.port,
    user: conn.user,
    password: conn.password,
    database: conn.database,
    waitForConnections: true,
    connectionLimit: 3, // Hostinger shared MySQL — keep the footprint tiny
    connectTimeout: 15000,
    multipleStatements: false, // hard block stacked statements
    dateStrings: false,
    // 502/504 lesson: shared MySQL + NAT firewalls silently kill idle sockets,
    // so a stale pooled connection hangs until the proxy gives up. TCP keepalive
    // keeps sockets alive through the firewall; short idle expiry drops them
    // here instead of handing dead connections to the next admin request.
    enableKeepAlive: true,
    keepAliveInitialDelay: 10000,
    maxIdle: 2,
    idleTimeout: 60000,
  });
  poolKey = key;
  return pool;
}

export async function closeErpPool(): Promise<void> {
  if (pool) await pool.end().catch(() => { /* ignore */ });
  pool = null;
  poolKey = "";
}

// ───────── 502/504 defence: per-query deadline + one transient retry ─────────

/** One ERP round-trip must NEVER outlive the proxy timeout — hanging here is
 *  what turned into 502/504 in the ERP sync section. 20s covers the slowest
 *  shared-MySQL page query with margin to answer the admin panel cleanly. */
const QUERY_DEADLINE_MS = 20_000;

/** Errors that mean the CONNECTION (not the SQL) went bad — a fresh connection
 *  retry succeeds. Includes the idle-killed socket and the Hostinger
 *  max-user-connections blip. */
const TRANSIENT_RE =
  /ECONNRESET|ECONNREFUSED|EPIPE|ETIMEDOUT|EAI_AGAIN|PROTOCOL_CONNECTION_LOST|PROTOCOL_SEQUENCE_TIMEOUT|ER_CON_COUNT_ERROR|ER_MAX_USER_CONNECTION|ER_HOST_NOT_FOUND|ER_BAD_DB_ERROR_NO_SUCH/i;

async function withDeadline<T>(p: Promise<T>, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, rej) => {
        timer = setTimeout(() => rej(new Error(`ERP query timed out after ${QUERY_DEADLINE_MS / 1000}s (${what})`)), QUERY_DEADLINE_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Deadline + single transient retry. Used by every helper below (and directly
 *  by the sync engine). The retry re-dials a FRESH connection, which is exactly
 *  what survives the shared-host idle-kill between admin clicks. Returns the
 *  raw mysql2 tuple `[rows, fields]` like pool.query does. T is inferred from
 *  the query callback (e.g. `mysql.RowDataPacket[]`). */
export async function erpQueryRetry<T>(
  run: (pool: mysql.Pool) => Promise<[T, unknown]>,
  what: string,
): Promise<[T, unknown]> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      return await withDeadline(erpPool().then((p) => run(p)), what);
    } catch (e) {
      lastErr = e;
      await closeErpPool(); // hung/dead socket — rebuild the pool before retrying
      const msg = e instanceof Error ? e.message : String(e);
      if (attempt === 1 && TRANSIENT_RE.test(msg)) {
        await new Promise((r) => setTimeout(r, 1200));
        continue;
      }
      throw e;
    }
  }
  throw lastErr; // unreachable — keeps TS happy
}

// ───────── read-only enforcement ─────────

const READ_ONLY_RE = /^\s*(SELECT|SHOW|DESCRIBE|DESC|EXPLAIN)\b/i;

/** Throw unless the statement is guaranteed read-only. */
export function assertReadOnly(sql: string): void {
  const trimmed = sql.trim().replace(/;\s*$/, "");
  if (!READ_ONLY_RE.test(trimmed)) {
    throw new Error("BLOCKED: the ERP MySQL connection is strictly read-only");
  }
  if (trimmed.includes(";")) {
    throw new Error("BLOCKED: multiple SQL statements are not allowed on the ERP connection");
  }
}

/** Only bare identifiers (letters, digits, _, $) survive this. */
export function assertIdentifier(name: string): string {
  if (!/^[\w$]+$/.test(name)) throw new Error(`Blocked identifier: ${name}`);
  return name;
}

// ───────── status / explorer (all read-only) ─────────

export type ErpStatus = {
  configured: boolean;
  connected: boolean;
  error?: string;
  version?: string;
  database?: string;
  host?: string;
  tables?: number;
};

/** Flatten any error (incl. Node AggregateError from multi-IP connects) into readable text. */
export function erpErrorText(e: unknown): string {
  if (e instanceof AggregateError && Array.isArray(e.errors)) {
    return e.errors.map((x) => (x instanceof Error ? `${x.message}${(x as NodeJS.ErrnoException).code ? ` [${(x as NodeJS.ErrnoException).code}]` : ""}` : String(x))).join("; ");
  }
  if (e instanceof Error) {
    const code = (e as NodeJS.ErrnoException).code;
    return `${e.message}${code && !e.message.includes(code) ? ` [${code}]` : ""}`;
  }
  return String(e);
}

/** Quick connectivity probe: SELECT VERSION() + table count. */
export async function testErpConnection(): Promise<ErpStatus> {
  try {
    const conn = await erpConn();
    if (!conn) return { configured: false, connected: false, error: "No credentials saved" };
    const [vRows] = await erpQueryRetry<mysql.RowDataPacket[]>(
      (p) => p.query<mysql.RowDataPacket[]>("SELECT VERSION() AS v"), "connection probe",
    );
    const [tRows] = await erpQueryRetry<mysql.RowDataPacket[]>(
      (p) => p.query<mysql.RowDataPacket[]>(
        "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE()"
      ), "table count",
    );
    return {
      configured: true,
      connected: true,
      version: String(vRows[0]?.v ?? ""),
      database: conn.database,
      host: `${conn.host}:${conn.port}`,
      tables: Number(tRows[0]?.n ?? 0),
    };
  } catch (e) {
    return { configured: true, connected: false, error: erpErrorText(e) };
  }
}

export async function listErpTables(): Promise<{ name: string; rows: number | null }[]> {
  // NOTE: alias must NOT be `rows` — reserved keyword in MariaDB (Hostinger ERP runs MariaDB).
  const [rows] = await erpQueryRetry<mysql.RowDataPacket[]>(
    (p) => p.query<mysql.RowDataPacket[]>(
      `SELECT table_name AS name, table_rows AS row_count FROM information_schema.tables
       WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE' ORDER BY table_name`
    ), "table list",
  );
  return rows.map((r) => ({ name: String(r.name), rows: r.row_count === null ? null : Number(r.row_count) }));
}

export async function describeErpTable(table: string): Promise<{ field: string; type: string; null: string; key: string }[]> {
  const t = assertIdentifier(table);
  const [rows] = await erpQueryRetry<mysql.RowDataPacket[]>(
    (p) => p.query<mysql.RowDataPacket[]>("DESCRIBE `" + t + "`"), `describe ${t}`,
  );
  return rows.map((r) => ({ field: String(r.Field), type: String(r.Type), null: String(r.Null), key: String(r.Key ?? "") }));
}

export async function countErpTable(table: string): Promise<number> {
  const t = assertIdentifier(table);
  const [rows] = await erpQueryRetry<mysql.RowDataPacket[]>(
    (p) => p.query<mysql.RowDataPacket[]>(`SELECT COUNT(*) AS n FROM \`${t}\``), `count ${t}`,
  );
  return Number(rows[0]?.n ?? 0);
}

/**
 * Internal read-only query runner (SELECT only, bound params). Used by the
 * sync engine for ERP-side JOINs (e.g. godown ⇄ firm lookups). Every statement
 * here is built in code from validated identifiers — never from user input.
 */
export async function erpQuery(sql: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
  assertReadOnly(sql);
  const [rows] = await erpQueryRetry<mysql.RowDataPacket[]>(
    (p) => p.query<mysql.RowDataPacket[]>(sql, params), sql.slice(0, 40),
  );
  return rows as unknown as Record<string, unknown>[];
}

/** Rows-only deadline+retry runner for arbitrary read-only statements built by
 *  the sync engine (no read-only assert here — callers assert before calling).
 *  Lives beside erpQueryRetry so engine files never import mysql2 directly. */
export async function erpQueryRows(sql: string, params: unknown[] = [], what = "query"): Promise<Record<string, unknown>[]> {
  const [rows] = await erpQueryRetry<mysql.RowDataPacket[]>(
    (p) => p.query<mysql.RowDataPacket[]>(sql, params), what,
  );
  return rows as unknown as Record<string, unknown>[];
}

/**
 * Generic ticked-column page fetch: SELECT the mapped + ticked columns from an
 * ERP table with LIMIT/OFFSET. Used by the sync engine AND the admin data
 * browser ("ticked columns appear on the admin panel").
 */
export async function fetchErpPage(
  table: string,
  columns: string[],
  opts: { limit?: number; offset?: number; orderBy?: string; /** secondary sort key — makes OFFSET windows stable when the sort column repeats (duplicate SKUs) */ orderByTiebreak?: string; searchCol?: string; search?: string; extraWhere?: string; extraParams?: unknown[] } = {}
): Promise<Record<string, unknown>[]> {
  const t = assertIdentifier(table);
  const cols = columns.length ? columns.map(assertIdentifier) : ["*"];
  const limit = Math.min(Math.max(1, opts.limit ?? 200), 1000);
  const offset = Math.max(0, opts.offset ?? 0);
  const colList = cols.includes("*") ? "*" : cols.map((c) => "`" + c + "`").join(", ");
  let sql = `SELECT ${colList} FROM \`${t}\``;
  const params: unknown[] = [];
  const wheres: string[] = [];
  if (opts.searchCol && opts.search) {
    const sc = assertIdentifier(opts.searchCol);
    wheres.push(`CAST(\`${sc}\` AS CHAR) LIKE ?`);
    params.push(`%${opts.search}%`);
  }
  // extraWhere is generated internally (assertIdentifier-checked columns only)
  // with bound params — the ERP stays strictly read-only
  if (opts.extraWhere) wheres.push(opts.extraWhere);
  if (wheres.length) sql += ` WHERE ${wheres.join(" AND ")}`;
  if (opts.extraParams?.length) params.push(...opts.extraParams);
  if (opts.orderBy) {
    sql += ` ORDER BY \`${assertIdentifier(opts.orderBy)}\``;
    // tiebreaker: rows sharing the sort value (the ERP has 394 SKUs keyed under
    // several firm books) must come back in ONE deterministic order — without it
    // LIMIT/OFFSET windows drift run to run and rows get skipped or re-read
    if (opts.orderByTiebreak) sql += `, \`${assertIdentifier(opts.orderByTiebreak)}\``;
  }
  sql += ` LIMIT ${limit} OFFSET ${offset}`;
  const [rows] = await erpQueryRetry<mysql.RowDataPacket[]>(
    (p) => p.query<mysql.RowDataPacket[]>(sql, params), `page ${t}@${offset}`,
  );
  return rows as unknown as Record<string, unknown>[];
}
