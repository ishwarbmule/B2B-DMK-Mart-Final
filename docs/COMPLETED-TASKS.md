# DMK Mart B2B — Completed Tasks Checklist

> Status date: 2026-12-14 · all items below are verified done on production
> (https://b2b-dmk-mart.vercel.app). Verification = dedicated script + live-API or
> browser check, not just code review.

| # | Task | Status | Verification |
|---|------|--------|--------------|
| 1 | Customer-level directory pricing: pickup source & delivery source per customer (own tier / slab tier1–5 / mirror pickup / hidden) | ✅ Done | 20-point A–T matrix, all PASS (prod) |
| 2 | Catalog hiding of pickup/delivery prices follows the customer flags everywhere (product cards, detail, cart, checkout, brochure) | ✅ Done | Same A–T sweep |
| 3 | Multi-warehouse: Kolhar + DMK Mart Pune live; stock split correct | ✅ Done | 4,675 stock rows backfilled; location cases A–D PASS (Supa→Kolhar, Pune→Pune) |
| 4 | Kolhar silent-disable root cause fixed (selection-state id/code key precedence) | ✅ Done | Re-apply + resync verified sticky |
| 5 | Kolhar service areas (nearbyCities) configured | ✅ Done | Buyer-city routing verified |
| 6 | Brochure: delivery-rate column in product list | ✅ Done | Generated brochure check |
| 7 | Brochure toggles: delivery pricing on/off · price-tier show/hide · include out-of-stock · OOS qty/price show/hide | ✅ Done | Option matrix verified |
| 8 | TextBee SMS provider (gateway device + API key) for OTP / forgot-password / order OTP | ✅ Done | Live send test via settings; config stored in Admin → Settings |
| 9 | WACRM WhatsApp provider | ✅ Done | Same config flow |
| 10 | Admin order editing: add/remove/swap products, change price & qty (server re-price, pins respected) | ✅ Done | Order-workflow verify script + live check |
| 11 | Order confirmation flow → barcode labels print from final confirmed order (products × qty) | ✅ Done | Ship-now label check |
| 12 | Barcode label layout: product name added (below barcode, above price) | ✅ Done | Print page check |
| 13 | Customer order-history visibility gate: nothing before admin confirm; total only after confirm | ✅ Done | Customer-view check |
| 14 | Admin ERP order PDF upload | ✅ Done | PDF fields check |
| 15 | "Invoice" → "Estimate" rename site-wide (admin, customer, print), EST numbering scheme | ✅ Done | Wording verify script |
| 16 | `/api/categories` 500 fixed (real TopCategory tree) | ✅ Done | Live endpoint returns tree |
| 17 | Crawler auth hardening (buyer token) + small-file exemption | ✅ Done | Request-matrix check |
| 18 | Customer store photos (Cloudinary): signup upload · My Account manage · Admin customer panel manage | ✅ Done | `verify-store-photos.sh` + signed-upload path check |
| 19 | Git: full history pushed to old repo; clean production import + sync pushed to new main repo `dmkmart/DMK-Mart-B2B` (zero secrets) | ✅ Done | `git ls-remote` both tips verified |
| 20 | Launch-day data reset: orders, order items, customers, per-product overrides, OTPs, activity logs, stock transfers wiped; catalog/pricing/ERP/offers/coupons/ads/settings untouched | ✅ Done | Purge report: deleted 6 orders (109 items), 46 customers, 6 OTPs, 386 logs, 2 transfers · kept 4,732 products, 45 brands, 4,692 stock rows, 4,732 ERP mirrors, 16 settings |
| 21 | Launch docs: this checklist + full chat-history/work log | ✅ Done | `docs/` committed to both repos |
| 22 | Hostinger env file with REAL values (Vercel-only slots clearly marked) | ✅ Done | `download/hostinger-deploy/.env` + deployment doc |

## In-treasury facts (for the next session)

- ERP is **read-only** by strict guard — every write path is blocked by design.
- Offers: 0 · Coupons: 0 (owner creates these live when wanted — none were deleted).
- Admin users table: 0 rows — the Super Admin login is env/credential based
  (`ADMIN_LOGIN_ID` / `ADMIN_PASSWORD`), not a DB row.
- SMS/WhatsApp/ERP credentials live in the `Setting` table → they survived the purge.
- Test-customer master list (phones/plain passwords) is stored **locally only**:
  `scripts/customer-master-rows.json` (git-ignored in the clean repo; the new repo
  ships `scripts/customer-master-rows.example.json` instead).
- Pre-purge data backup: `download/backup-pre-launch-2026-12-14/` (local, not in git).

## Optional backlog (not started)

- React Native official `.aab` store build.
- Product Excel import exclusion rules.
- Batch E (E1–E10) and Batch A–D sweeps.
