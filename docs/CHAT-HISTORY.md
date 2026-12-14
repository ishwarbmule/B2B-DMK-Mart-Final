# DMK Mart B2B — Full Chat History & Work Log

> Compiled 2026-12-14 · covers the entire build from first commit to launch day.
> This file is documentation only — no credentials are recorded here. Secrets live
> only in local git-ignored files (`scripts/save-erp-creds.js` local values,
> `scripts/erp-creds.local.json`) and in the Vercel project environment.

---

## 1. Project Overview

- **Product**: DMK Mart B2B e-commerce platform (FMCG/electrical wholesale) for DMK Mart, Pune.
- **Stack**: Next.js App Router + TypeScript + Tailwind, Prisma ORM, Neon Postgres (app DB,
  pooled endpoint via PgBouncer), Cloudinary (images), Hostinger MySQL (ERP, **read-only**),
  Vercel (hosting, auto-deploy on push to `main`).
- **Brand**: yellow/black/amber theme, DMK Mart logo, "Estimate-first" order flow.
- **Live site**: https://b2b-dmk-mart.vercel.app (Vercel). Hostinger VPS deployment prepared
  (see `deploy/hostinger/`).
- **Repos**:
  - Old/dev: `ishwarbmule/B2B-DMK-Mart-Final` (full git history)
  - New main: `dmkmart/DMK-Mart-B2B` ("clean production import" — same code, sensitive
    local-only files excluded, README + example files added)

## 2. Architecture Notes

- **Multi-warehouse**: `Warehouse` (name/code/city/address/active/nearbyCities) +
  `WarehouseStock` (warehouseId+productId unique). Buyer's city is matched against
  warehouse `nearbyCities` → home warehouse auto-selected; buyers can switch manually
  on the choose-warehouse page. Product APIs scope by `x-warehouse-id` or buyer home
  warehouse and return `buyerWarehouse` in the payload.
- **Pricing engine** (`src/lib/pricing.ts`): server-side repricing on every order.
  Precedence: item pins → customer-level rules (customer-wide pickup/delivery source,
  tier1–tier5 slab columns) → global product prices. Free-goods guard skips zero-price
  lines. `Customer.pickupSource` / `Customer.deliverySource` support `""` (buyer's own
  tier column), `tier1..tier5`, `"pickup"`, `"hidden"` (no prices anywhere).
- **ERP integration**: direct MySQL connection (mysql2, STRICT read-only guard — SELECT /
  SHOW / DESCRIBE only). ERP godowns map to site warehouses via `erp_wh_neon_map`
  (authoritative: `erp_sync_selected_whids` > `erp_sync_selected_whcodes`).
  Sync actions: `action=resync&stage=warehouses|stock|products`; apply routes POST
  `{ids:[...]}` to flip activation. Cron deep-sync daily 05:00 IST (`CRON_SECRET`).
  Admin module: ERP Data (MySQL) — status/selection/apply/sync/data/columns/settings.
- **Auth**: admin login (`/api/admin/login`, env `ADMIN_LOGIN_ID`/`ADMIN_PASSWORD`,
  HMAC token via `ADMIN_AUTH_SECRET`); buyer login (`/api/auth/login`, phone+password,
  `x-customer-token`, `CUSTOMER_AUTH_SECRET`). Staff roles: Super Admin / Manager with
  permission-gated sections.
- **Notifications**: SMS via **textbee.dev** (gateway device + API key, configured in
  Admin → Settings), WhatsApp via **wacrm.tech** (configured in Admin → Settings).
  Both live in the `Setting` table — survive data resets.
- **Images**: Cloudinary signed uploads (`CLOUDINARY_*` env). Catalog images live in
  `dmk-mart/` folders (categories, products, customers for store photos).

## 3. Work Timeline

### Phase 1 — Customer-level directory pricing + pickup/delivery hiding (complete)
- Customer-wide pricing: per-customer source for pickup and delivery prices
  (own tier column / specific slab / mirror pickup / fully hidden).
- 20-point verification (A–T) all PASS on production.

### Phase 2 — Two-warehouse fix + Kolhar activation (complete)
- **Root cause** of Kolhar silently disabled: selection-state lookup preferred
  warehouse **ids** over ERP godown ids, so re-applied ERP godowns never stuck.
- Fix applied to both warehouses; 4,675 warehouse-stock rows backfilled;
  Kolhar service areas configured (buyer cities around Supa/Kolhar belt).
- Commit `7ad2605` pushed. Location-aware verification (cases A–D: Supa buyer →
  Kolhar home warehouse, Pune buyer → DMK Mart Pune) all PASS.

### Phase 3 — Brochure enhancements (complete)
- Download-brochure section: delivery-rate option added to the product list output.
- Toggles: delivery-pricing on/off, price-tier show/hide, include out-of-stock
  products, show/hide OOS stock quantity & prices — all reflected in the generated
  brochure.
- Commit `acbf5cc` (+ later wording fixes in verify scripts).

### Phase 4 — TextBee SMS + WACRM WhatsApp (complete)
- Provider integrations studied and implemented against the real APIs
  (textbee.dev gateway/sendSMS; wacrm.tech send endpoint).
- Used for: forgot-password OTP, order OTP, admin/customers notifications.
- Credentials are configured in Admin → Settings (stored in DB, masked in UI).

### Phase 5 — Admin order authority + estimate-first workflow (complete)
- Admin can edit orders: add/remove/swap products, change price and quantity
  (server re-prices, pins respected).
- Final-confirm flow: barcode labels print from the **final confirmed** order
  (product list × quantity); labels now show the product name (below barcode,
  above price).
- Customer visibility gating: before admin confirmation customers see nothing in
  order history; after confirmation they see the order **total only**.
- Admin can upload the ERP order PDF against an order.
- "Invoice" renamed to **"Estimate"** across admin/customer/print surfaces;
  estimate numbering keeps the `DMK/2026-27/EST/…` scheme (INV retired).
- Commit `bab305d`; verification script `788b632` (production order-workflow
  checks: ERP PDF fields, print pages wording, customer total-only rule, PDF
  route auth, ship-now barcode labels + local SQLite e2e 32 checks).

### Phase 6 — Broken endpoints fixed (complete)
- `/api/categories` 500 fixed — now serves the real TopCategory tree (the old
  query pointed at a non-existent model — broken since day one).
- Crawler: buyer-token auth + small-file exemption. Commit `9d94a0a`.

### Phase 7 — Customer store photos via Cloudinary (complete)
- `Customer.storePhotos` (JSON array of Cloudinary URLs, folder `dmk-mart/customers/`).
- Upload at **account creation** (signup flow), manage in **My Account**
  (view/add/remove), view/delete in **Admin → Customer Management**.
- Routes: `/api/account/store-photos`, `/api/admin/customers/[id]/store-photos`;
  signed-upload helper `src/lib/cloudinary.ts`. Commit `117d576`.

### Phase 8 — Git push to both repos (complete)
- Old repo: full history pushed (tip `cdb6bd3` at purge-route deploy).
- New repo `dmkmart/DMK-Mart-B2B`: clean production import `ed01a21` (README +
  sanitized example files; ERP creds, release keystore, customer password list,
  cron secret excluded) + sync commit `3a8a685` (store photos + latest work).
- Verified: zero secrets in the new repo (11 credential-affected files restored to
  sanitized versions; final scan clean).

### Phase 9 — Launch-day data reset (2026-12-14, complete)
- Guarded admin route `POST /api/admin/maintenance/purge` (admin token + explicit
  `confirm` phrase) — snapshots everything it deletes and returns the snapshot for
  off-DB backup, then wipes FK-safe.
- **Deleted**: 6 test orders (+109 items), 46 test customers (+1 per-product price
  override), 6 OTP codes, 386 activity logs, 2 stock transfers (+2 items),
  0 returns / 0 purchases (already empty).
- **Kept intact**: 4,732 products, 45 brands, 8 top / 8 mid / 101 end categories,
  5 warehouses, 4,692 warehouse-stock rows, 4,732 ERP product mirrors, 1,007 sync
  events, 16 settings, 1 ad, 1 slider, 1 salesperson, 3 warehouse managers,
  0 offers / 0 coupons (as before).
- Backups stored locally: `download/backup-pre-launch-2026-12-14/`
  (`backup.json` API pull + `purge-backup.json` route snapshot). **Not committed**
  (contains customer contact data).
- Post-purge verification: customers 0, orders 0 via admin API; storefront healthy
  (login gate working, `/api/categories` serving real tree, products API auth-gated).

## 4. Verification Scripts Inventory (scripts/)

- `verify-customer-wide-pricing.mjs` — A–T pricing matrix vs production.
- `verify-location-aware-pricing*.mjs` — warehouse routing per buyer city.
- `verify-production-order-workflow*.mjs` / `verify-estimate-wording*.mjs` —
  ERP PDF fields, estimate wording, customer total-only rule, PDF auth, barcode labels.
- `verify-brochure*.mjs` — brochure option matrix.
- `verify-store-photos.sh` — store-photo flows.
- `erp-mysql-e2e.ts`, `erp-probe.js`, `probe-erp*.ts` — ERP connectivity probes.
- `push-with-backoff.mjs [remote] [branch]` — flaky-network push helper.

## 5. Launch / Ops Runbook

1. **Deploy target Hostinger VPS** — `deploy/hostinger/HOSTINGER-DEPLOYMENT.md`
   (pm2 `ecosystem.config.cjs`, nginx conf, `setup-hostinger.sh`).
2. **Env file** — generated REAL-values `.env` for Hostinger in
   `download/hostinger-deploy/.env` (chmod 600). Values that exist only in the
   Vercel project are marked `COPY FROM VERCEL` (7 slots: app DB URLs ×2, auth
   secrets ×2, cron secret, Cloudinary key/secret).
3. **ERP on the same Hostinger server** → `ERP_MYSQL_HOST=localhost` (fallback to
   public hostname documented in the file).
4. **Cron**: daily 05:00 IST deep sync via `?key=CRON_SECRET` (crontab example in
   deployment doc).
5. **Builder-panel deploys** (git → build → publish): set **Runtime = Node.js 22**
   (not Bun — Next 16 Turbopack's PostCSS child process dies under Bun and the
   build panics), **Build command = `npm run build:hostinger`** (dedicated
   webpack build, validated locally), **Start command = `npm start`** (now runs
   plain Node). Vercel keeps its own Turbopack build — unchanged.
6. **DNS**: point the domain at Hostinger, set `NEXT_PUBLIC_SITE_URL=https://<domain>`,
   rebuild. Vercel keeps working in parallel during migration.

## 6. Remaining / Optional Backlog

- React Native official `.aab` release build (debug builds verified).
- Product Excel import exclusion rules refinement.
- Batch E (E1–E10) + Batch A–D verification sweep.
- Optional: post-launch, decide whether the clean-import repo becomes the sole
  remote and the old repo is archived.
