# DMK Mart B2B — Wholesale E-commerce Platform

A production B2B wholesale ordering platform for DMK Mart (housewares, plastics, kitchenware & more), built for registered retailer accounts: location-aware catalogs served from the nearest godown, tier-based pricing with fixed delivery rates, an admin-controlled order confirmation workflow with estimate printing and per-piece barcode labels, a PDF brochure generator, and direct read-only sync with the owner's ERP database.

Live site: **https://b2b-dmk-mart.vercel.app**

---

## Features

### Buyer storefront
- **Login-gated catalog** — nothing is public; every page requires an approved customer session.
- **Location-aware warehouses** — buyers are auto-assigned the nearest active godown (by city / nearby-belt); products, stock and prices are scoped per warehouse; manual switch via `/choose-warehouse`.
- **Tier pricing + fixed delivery rate** — pickup price = the buyer's own tier column; delivery price = the product's fixed `deliveryRate` (never changes with tier). Per-customer overrides (pins) and per-customer "wide" rules (e.g. buyer sees a different tier column) supported; hidden-rate modes for pickup/delivery.
- **Cart + checkout** — pickup or delivery, per-order delivery fee, coupon validation, WhatsApp opt-in.
- **Order visibility gating** — before admin confirmation the buyer sees nothing; after confirmation the buyer sees the order **total amount only** (no item breakdown).
- **Forgot-password / OTP flows** — OTP via SMS gateway or WhatsApp; without a gateway everything runs in demo mode.

### Admin portal (`/admin`)
- Full CRUD over products, brands, categories, customers, warehouses, stock, staff, site content, coupons, ads, sliders, pages.
- **Order workflow** — edit any placed order (change quantity, price, add/remove/swap products), then **final confirmation** assigns serials and releases the order to the buyer. Delivery next-date planning, out-of-stock lines auto-planned.
- **Estimate printing** — every document is an **Estimate** (`EST/…` numbering, "Estimate No.", no "Invoice" wording anywhere). A4 print layout + per-piece **barcode label sheet** (labels expand by quantity, carry product name, price and configurable company header).
- **ERP order PDF** — upload the order document exported from the other ERP software (Cloudinary raw file) against an order and send its link to the buyer.
- **PDF brochure generator** — pick warehouse, companies, categories, price tier; toggles for *show price tier*, *show delivery rate*, *include all products (in stock + out of stock)*, and separate out-of-stock controls (*show stock chip*, *show prices on OOS*). Everything reflects in the downloaded PDF; large PDFs auto-upload to Cloudinary for sharing.
- **Reports / POS / salesteam panel / financials / activity logs / stock transfers**.

### Notifications (Admin → Settings; stored in DB, no redeploy needed)
- **SMS providers**: `TEXTBEE` (free — your own Android phone becomes the gateway via [textbee.dev](https://textbee.dev); needs an account API key + optional device id), `TWILIO`, `MSG91`, `FAST2SMS`, `TWOFACTOR`, or `OFF` (demo).
- **WhatsApp providers**: `WACRM` (self-hosted [wacrm](https://github.com/ArnasDon/wacrm) CRM speaking the official Meta Cloud API — paste its base URL + `wacrm_live_…` API key), `META` Cloud API direct (phone number id + permanent token), `ULTRAMSG`, `GREENAPI`, or `OFF`.
- Delivery chain: **WhatsApp → SMS gateway → demo log**. Templates (`otp_login`, `order_placed`, `order_status`) configurable; test buttons in Settings.
- Used for: login/forgot-password OTP, order-placed acknowledgment with delivery OTP, order status updates.

### ERP integration (read-only)
- Direct connection to the owner's Hostinger **MySQL** ERP database. Every query passes a read-only guard (SELECT/SHOW/DESCRIBE/EXPLAIN only).
- Admin-driven sync: select godowns → map them to website warehouses → pull products/stock/images; activation stays last-writer-wins with admin.
- Daily deep-sync cron (`/api/cron/erp-sync`, guarded by `CRON_SECRET`).

---

## Tech stack

| Layer | Choice |
|---|---|
| Framework | Next.js 16 (App Router) + React 19 + TypeScript |
| Styling | Tailwind CSS 4, shadcn/radix-ui components |
| ORM | Prisma 6 |
| Production DB | Neon Postgres (`postgresql` provider) |
| Local dev DB | SQLite twin (`prisma/schema.sqlite.prisma` + `db/custom.db`) |
| ERP database | Hostinger MySQL via `mysql2` (read-only) |
| Images / file share | Cloudinary |
| PDF | `pdfmake` (brochure, estimates, barcode sheets) |
| Barcodes / QR | `qrcode` |
| Notifications | TextBee / Twilio / MSG91 / Fast2SMS / 2Factor · WhatsApp via WACRM / Meta Cloud API / UltraMsg / Green API |
| Hosting | Vercel (auto-deploy) · optional Hostinger VPS kit in `deploy/hostinger/` |

---

## Project structure

```
src/
  app/                    # App Router pages + API routes
    admin/                # admin portal pages (orders, estimate, barcodes…)
    api/
      auth/               # customer auth (login, OTP send/verify, session, me)
      admin/              # admin APIs (orders-flow, brochure, erp-direct/*, sms/test, …)
      orders/             # buyer order placement + gated history
      cron/               # ERP deep-sync cron
  components/
    dmk/                  # storefront UI
    admin/                # admin modules (orders, brochure, barcode studio, settings…)
  lib/                    # domain logic
    pricing.ts            # owner-rule pricing engine (tier pickup, fixed delivery rate)
    brochure.ts           # brochure filters + product loading + PDF generation
    brochure-doc.ts       # pdfmake doc definition (cards, TOC, cover, QR)
    sms.ts / whatsapp.ts  # notification gateways + unified notifyCustomer()
    erp-mysql.ts          # read-only ERP connection guard
    erp-direct-sync.ts    # godown selection → warehouse mapping → stock sync
    customer-auth.ts      # customer session tokens (HMAC)
prisma/
  schema.prisma           # production schema (postgres)
  schema.sqlite.prisma    # local dev twin (sqlite)
mobile/                   # React Native customer Android app (APK/AAB via CI)
deploy/hostinger/         # VPS deployment kit (PM2, nginx, setup script, .env template)
scripts/                  # ops + verification drivers (see below)
```

---

## Getting started

```bash
npm install
cp .env.example .env        # fill values (see table below)
npm run db:local            # create + seed local SQLite twin (scripts/seed-sqlite-twin.mjs)
npm run dev                 # http://localhost:3000
```

Production build (standalone output, used by both Vercel and the Hostinger kit):

```bash
npm run build
npm start                   # runs .next/standalone/server.js
```

### Environment variables (`.env` — never commit real values)

| Variable | Purpose |
|---|---|
| `APP_DATABASE_URL` / `APP_DATABASE_URL_DIRECT` | Neon Postgres (pooled app / direct migrations) |
| `ERP_MYSQL_HOST/PORT/USER/PASSWORD/DATABASE` | Owner ERP MySQL (read-only). On the same Hostinger server use `localhost` |
| `NEXT_PUBLIC_SITE_URL` | Absolute site URL (sitemap, robots) |
| `ADMIN_LOGIN_ID` / `ADMIN_PASSWORD` | Admin panel login (override the built-in defaults in production) |
| `ADMIN_AUTH_SECRET` / `CUSTOMER_AUTH_SECRET` | HMAC secrets for session tokens |
| `CRON_SECRET` | Guard for `/api/cron/erp-sync` |
| `CLOUDINARY_CLOUD_NAME/API_KEY/API_SECRET` | Image hosting + brochure/PDF sharing |

SMS/WhatsApp gateway credentials are **not** env vars — they live in the `Setting` table and are managed from **Admin → Settings** (hot-reloadable, masked).

> Local-only secret files (gitignored): `scripts/erp-creds.local.json` (real ERP credentials used by the ops scripts), `scripts/customer-master-rows.json` (test-customer rows for the verify scripts — template: `scripts/customer-master-rows.example.json`).

---

## Order lifecycle

1. Buyer places an order → number `DMK/<fy>/EST/<serial>`; buyer sees nothing yet.
2. Admin edits freely (quantities, prices, add/remove products) — totals are server-recomputed.
3. Admin **final confirmation** → shipping serials assigned, stock reserved, planned (OOS) lines tracked.
4. Buyer now sees the order with **total amount only**.
5. Barcode label sheet prints exactly the final confirmed list, expanded per piece.
6. Admin can upload the ERP-exported order PDF and share it with the buyer.

---

## Verification scripts (`scripts/`)

Drivers used to verify the live site and the local twin (they read the gitignored
`customer-master-rows.json` for test credentials):

| Script | What it verifies |
|---|---|
| `verify-all-pages.mjs` | Full crawl: every sitemap URL + key pages + admin APIs → zero errors |
| `verify-order-workflow-local.cjs` | Local E2E: EST numbering, hidden-until-confirmed, admin edit/add/remove, total-only visibility, barcode sheet, ERP PDF wiring (32 checks) |
| `verify-brochure-notify-local.mjs` | Brochure toggles (OOS inclusion, price/delivery toggles) + SMS/WhatsApp demo channel |
| `verify-location-wise-catalog.mjs` | Warehouse auto-assignment + per-godown catalog scoping |
| `verify-customer-wide-pricing.mjs` | Customer-wide price authority, pins, hidden-rate modes |
| `detect-prod-secrets.mjs` | Which signing secrets production actually uses (no values printed) |
| `seed-sqlite-twin.mjs` | Seed the local SQLite twin |
| `gen-hostinger-env.mjs` | Generate the real production `.env` for the Hostinger server |

---

## Deployment

**Vercel (current)** — pushes to `main` auto-deploy; set the env vars in the project settings.

**Hostinger VPS (same server as the ERP database)** — complete kit in `deploy/hostinger/`:
`HOSTINGER-DEPLOYMENT.md` (step-by-step), `setup-hostinger.sh`, `ecosystem.config.cjs` (PM2), `nginx-dmkmart.conf`, and a `.env.example` with 7 "copy from Vercel" slots. The ERP connection switches to `localhost` — same data, zero network hops, still read-only.

---

## Security notes

- No credentials, tokens or customer data are committed. Real values live in gitignored local files (`scripts/erp-creds.local.json`, `customer-master-rows.json`, `.env`).
- All admin/customer surfaces are session-gated; ERP access is read-only by construction.
- If a token was ever shared in chat, rotate it in GitHub → Developer settings.

## Ownership

Private business project of DMK Mart. All rights reserved.
