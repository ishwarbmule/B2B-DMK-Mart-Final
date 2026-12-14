/**
 * Generate the production .env for the HOSTINGER deployment into
 * download/hostinger-deploy/.env — REAL values for everything stored in this
 * repo (ERP creds, admin login, Cloudinary cloud); the values that live only
 * in the Vercel project get clearly marked COPY-FROM-VERCEL slots.
 * Secrets are written to the file only — never printed to the chat.
 */
import { mkdirSync, writeFileSync, readFileSync } from "fs";

const src = readFileSync("/home/z/my-project/scripts/save-erp-creds.js", "utf8");
const pairs = [...src.matchAll(/key:\s*"(erp_db_\w+)",\s*value:\s*"([^"]*)"/g)];
const erp = Object.fromEntries(pairs.map((m) => [m[1], m[2]]));
if (!erp.erp_db_host || !erp.erp_db_user) throw new Error("ERP creds not found in save-erp-creds.js");

const env = `# ============================================================
# B2B DMK Mart — PRODUCTION .env for the HOSTINGER SERVER
# Generated 2026-12-14 (launch day) from the values the live site uses.
#
# WHERE THIS FILE GOES: project root on the Hostinger VPS, e.g.
#   /root/dmk-mart/.env        (keep it out of git — chmod 600)
#
# 7 values are marked "COPY FROM VERCEL" — they exist only in the Vercel
# project (Settings → Environment Variables → open a row → copy value).
# Every other value here is the REAL one in use today.
# ============================================================

# --- 1. App database (Prisma) — Neon Postgres — STAYS UNCHANGED ---
# The website database (accounts, orders, settings, catalog cache) STAYS on
# Neon. It must NOT move to Hostinger MySQL: that MySQL database is the ERP's
# own data and this app treats it strictly READ-ONLY. Keeping Neon means the
# Hostinger site serves the exact same live data as Vercel — zero migration.
APP_DATABASE_URL="COPY FROM VERCEL — APP_DATABASE_URL (the -pooler- endpoint)"
APP_DATABASE_URL_DIRECT="COPY FROM VERCEL — APP_DATABASE_URL_DIRECT (the direct, non-pooler endpoint)"

# --- 2. ERP MySQL — ON THE SAME HOSTINGER SERVER ---
# The ERP database runs on this same server, so the app connects over
# localhost (fast, and unaffected by hPanel remote-access limits).
# If localhost is refused by MySQL, switch ERP_MYSQL_HOST back to the public
# hostname below (it works while Remote MySQL is enabled in hPanel).
ERP_MYSQL_HOST="localhost"
# ERP_MYSQL_HOST="${erp.erp_db_host}"   # ← public hostname (fallback if localhost fails)
ERP_MYSQL_PORT="${erp.erp_db_port || "3306"}"
ERP_MYSQL_USER="${erp.erp_db_user}"
ERP_MYSQL_PASSWORD="${erp.erp_db_password}"
ERP_MYSQL_DATABASE="${erp.erp_db_name}"

# --- 3. Public site URL ---
# While the site still serves from Vercel this stays as-is. After DNS points
# the domain at the Hostinger server, change it to https://<your-domain> and
# rebuild (npm run build) so sitemap/robots links follow.
NEXT_PUBLIC_SITE_URL="https://b2b-dmk-mart.vercel.app"
# After DNS points at this server: change to https://<your-domain> and rebuild.

# --- 3b. Admin-portal build label (cosmetic — shown in the panel footer) ---
NEXT_PUBLIC_PORTAL_BUILD="production"

# --- 4. Admin panel login — the REAL production credentials ---
ADMIN_LOGIN_ID="B2B DMK Mart"
ADMIN_PASSWORD="1234"

# --- 5. Session signing secrets — MUST MATCH VERCEL EXACTLY ---
# If these differ from Vercel's values, every admin/customer session link
# signed by Vercel stops working on this server (and vice versa). Copy both
# from Vercel → Settings → Environment Variables.
ADMIN_AUTH_SECRET="COPY FROM VERCEL — ADMIN_AUTH_SECRET"
CUSTOMER_AUTH_SECRET="COPY FROM VERCEL — CUSTOMER_AUTH_SECRET"

# --- 6. ERP sync cron secret (daily 05:00 IST deep sync) ---
# The server's crontab sends it as ?key=... — see HOSTINGER-DEPLOYMENT.md.
CRON_SECRET="COPY FROM VERCEL — CRON_SECRET (or openssl rand -hex 32 and use the new one on this server)"

# --- 7. Cloudinary image hosting ---
CLOUDINARY_CLOUD_NAME="dmkmart"
CLOUDINARY_API_KEY="COPY FROM VERCEL — CLOUDINARY_API_KEY"
CLOUDINARY_API_SECRET="COPY FROM VERCEL — CLOUDINARY_API_SECRET"
`;

mkdirSync("/home/z/my-project/download/hostinger-deploy", { recursive: true });
writeFileSync("/home/z/my-project/download/hostinger-deploy/.env", env, { mode: 0o600 });
console.log("written: download/hostinger-deploy/.env (", env.length, "bytes )");
console.log("ERP host used:", erp.erp_db_host, "· db:", erp.erp_db_name ? "(name set)" : "MISSING");
