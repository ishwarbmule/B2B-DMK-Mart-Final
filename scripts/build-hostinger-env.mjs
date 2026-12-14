/**
 * build-hostinger-env.mjs — produce the COMPLETE launch .env for the Hostinger server.
 *
 * Real values recovered from the repo + production probing (2026-12-14):
 *   - ERP MySQL creds: scripts/save-erp-creds.js (real, in use on Vercel today)
 *   - admin login: same values the live site uses
 *   - ADMIN_AUTH_SECRET / CUSTOMER_AUTH_SECRET / CRON_SECRET: production uses
 *     CUSTOM secrets that CANNOT be read back from Vercel (dashboard hides them,
 *     HMAC signatures are irreversible) — so we issue FRESH strong ones for
 *     Hostinger. Consequence: sessions issued before cutover become invalid and
 *     everyone simply logs in again (customer table was wiped for launch anyway).
 *   - Neon DB URLs + Cloudinary key/secret: owner-only, retrieval steps inlined.
 *
 * Secrets land ONLY in download/hostinger-deploy/ (git-ignored). Never printed.
 */
import { writeFileSync, mkdirSync, existsSync, readFileSync } from "fs";
import { createHmac, randomBytes } from "crypto";

const OUT_DIR = "/home/z/my-project/download/hostinger-deploy";
mkdirSync(OUT_DIR, { recursive: true });

// --- stable fresh-secret cache (so re-runs don't rotate values) ---
const CACHE = `${OUT_DIR}/fresh-secrets-cache.json`;
let fresh = existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, "utf8")) : {};
if (!fresh.ADMIN_AUTH_SECRET) fresh.ADMIN_AUTH_SECRET = randomBytes(32).toString("hex");
if (!fresh.CUSTOMER_AUTH_SECRET) fresh.CUSTOMER_AUTH_SECRET = randomBytes(32).toString("hex");
if (!fresh.CRON_SECRET) fresh.CRON_SECRET = `dmkcron-${randomBytes(24).toString("hex")}`;
writeFileSync(CACHE, JSON.stringify(fresh, null, 1), { mode: 0o600 });

// --- real ERP creds from the repo (same source Vercel uses via Setting table) ---
const src = readFileSync("/home/z/my-project/scripts/save-erp-creds.js", "utf8");
const pairs = [...src.matchAll(/key:\s*"(erp_db_\w+)",\s*value:\s*"([^"]*)"/g)];
const erp = Object.fromEntries(pairs.map((m) => [m[1], m[2]]));
if (!erp.erp_db_user || !erp.erp_db_password) throw new Error("ERP creds not found in save-erp-creds.js");

const env = `# =====================================================================
# B2B DMK Mart — PRODUCTION .env for the HOSTINGER SERVER (launch file)
# Generated 2026-12-14 · filled with every value recoverable from the
# repo + production probing. ONLY 4 lines need pasting (STEP 1 + STEP 2).
#
# WHERE THIS FILE GOES
#   Project root on the Hostinger VPS, e.g. /root/dmk-mart/.env
#   chmod 600 .env  (never commit, never share)
#
# EASIEST ALTERNATIVE — pull ALL Vercel values at once (CLI decrypts the
# secrets the dashboard hides):
#   npm i -g vercel
#   vercel login                 (browser sign-in)
#   vercel link                  (choose the b2b-dmk-mart project)
#   vercel env pull vercel-prod.env --environment=production
#   ...then copy the four values below from vercel-prod.env.
# =====================================================================

# --- 1. App database (Neon Postgres) — STAYS ON NEON, NO MIGRATION -------
# STEP 1 → neon.tech → sign in → open your project → "Connect" button:
#   • choose "Pooled connection" (host contains "-pooler") → paste below as
#     APP_DATABASE_URL
#   • choose the direct/non-pooled string (no "-pooler") → APP_DATABASE_URL_DIRECT
#   Keep the same database, user and password shown there. sslmode=require.
APP_DATABASE_URL="PASTE-NEON-POOLED-URL-HERE"
APP_DATABASE_URL_DIRECT="PASTE-NEON-DIRECT-URL-HERE"

# --- 2. ERP MySQL — runs on the SAME Hostinger server (read-only app side)
# localhost is fastest and immune to hPanel remote-access limits. If MySQL
# refuses localhost, swap to the public hostname line below and rebuild.
ERP_MYSQL_HOST="localhost"
# ERP_MYSQL_HOST="${erp.erp_db_host}"
ERP_MYSQL_PORT="${erp.erp_db_port || "3306"}"
ERP_MYSQL_USER="${erp.erp_db_user}"
ERP_MYSQL_PASSWORD="${erp.erp_db_password}"
ERP_MYSQL_DATABASE="${erp.erp_db_name}"

# --- 3. Public site URL ---------------------------------------------------
# While Vercel still serves traffic keep this as-is. After DNS points the
# domain at Hostinger: set https://<your-domain> and rebuild (npm run build).
NEXT_PUBLIC_SITE_URL="https://b2b-dmk-mart.vercel.app"
NEXT_PUBLIC_PORTAL_BUILD="production"

# --- 4. Admin panel login (same as the live site) ------------------------
ADMIN_LOGIN_ID="B2B DMK Mart"
ADMIN_PASSWORD="1234"

# --- 5. Session signing secrets — FRESH VALUES FOR THIS SERVER -----------
# Vercel's real values cannot be read back (dashboard-hidden, HMAC-irreversible),
# so these are NEW strong randoms. Safe: sessions are per-domain; buyers just
# log in again (customer list was reset for launch anyway). If you prefer the
# exact Vercel values, copy ADMIN_AUTH_SECRET / CUSTOMER_AUTH_SECRET from
# vercel env pull output instead.
ADMIN_AUTH_SECRET="${fresh.ADMIN_AUTH_SECRET}"
CUSTOMER_AUTH_SECRET="${fresh.CUSTOMER_AUTH_SECRET}"

# --- 6. Cron secret (ERP auto-sync tick) ---------------------------------
# Fresh value. Point your scheduler (hPanel crontab or cron-job.org) at:
#   curl -s "https://<hostinger-host>/api/cron/erp-sync?key=<THIS CRON_SECRET>"
# every 15 minutes. (The same endpoint also accepts the admin-managed
# cron_secret setting; the env var below always wins.)
CRON_SECRET="${fresh.CRON_SECRET}"

# --- 7. Cloudinary image hosting -----------------------------------------
# STEP 2 → console.cloudinary.com → Settings (gear) → Access Keys:
#   copy the API Key and API Secret of the "dmkmart" cloud (reveal/copy button).
CLOUDINARY_CLOUD_NAME="dmkmart"
CLOUDINARY_API_KEY="PASTE-CLOUDINARY-API-KEY-HERE"
CLOUDINARY_API_SECRET="PASTE-CLOUDINARY-API-SECRET-HERE"

# =====================================================================
# NOTHING ELSE NEEDED — these are configured in the DATABASE, already live:
#   • SMS gateway (textbee): sms_enabled / sms_provider / sms_api_key /
#     sms_device_id ... — Admin → Settings (survives data resets)
#   • WhatsApp (wacrm): wa_enabled / wa_token / wa_base_url / templates
#   • ERP column mappings + warehouse selection + sync cursors (already synced:
#     last full sync 2026-12-14 07:23 UTC, 4,732 products, 4,692 stock rows)
# =====================================================================
`;

writeFileSync(`${OUT_DIR}/.env`, env, { mode: 0o600 });
writeFileSync(`${OUT_DIR}/hostinger.env`, env, { mode: 0o600 }); // non-dot copy for easy download
console.log("written:", `${OUT_DIR}/.env`, "and hostinger.env (", env.length, "bytes )");
console.log("ERP user set:", Boolean(erp.erp_db_user), "· db set:", Boolean(erp.erp_db_name), "· fresh secrets cached");
