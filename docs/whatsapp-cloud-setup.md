# WhatsApp Cloud API — Setup Guide (DMK Mart B2B)

The official Meta channel replaces the QR device for **automatic flows** (order placed,
order status, OTP). The free Baileys QR device stays as a **fallback** for free-form
manual sends. Priority chain everywhere:

```
Meta Cloud API (official templates) → free QR device (Baileys) → wa.me manual link
```

No QR scan for the official channel, no sockets running inside the server, no ban risk.

---

## 1. One-time Meta setup (~15-20 min)

1. **Business portfolio** — <https://business.facebook.com> → create/confirm "DMK Mart".
2. **App** — <https://developers.facebook.com> → My Apps → **Create App** → type **Business**
   → in the dashboard **Add product → WhatsApp → Set up**.
3. **Number** — App dashboard → WhatsApp → API Setup → **Add phone number** → OTP verify.
   IMPORTANT: use a dedicated business number. A number already registered to another
   business portfolio (a provider/agency onboarded it to Cloud API before) cannot be
   added again until the other portfolio releases it — see §5. A number active in the
   normal WhatsApp/WhatsApp Business app must be **deregistered from that app first**.
4. **Permanent token** — <https://business.facebook.com/settings> → Users → **System Users**
   → Add (Admin) → **Generate Token** → select the app → permissions:
   `whatsapp_business_messaging` + `whatsapp_business_management`. This token never expires.
5. Copy the **Phone Number ID** (App dashboard → WhatsApp → API Setup).

## 2. Hostinger env vars

```
WHATSAPP_CLOUD_TOKEN=EAAG...        # the permanent System-User token
WHATSAPP_CLOUD_PHONE_NUMBER_ID=123456789012345
```

With the vars unset the app behaves exactly as before (QR device only). Restart after adding:

```
git pull origin main && npm run build:hostinger && pm2 restart all
```

The admin page `/admin/whatsapp` shows a banner "Official Meta Cloud API active" once
configured; before that it shows "not configured".

## 3. Templates to create (WhatsApp Manager → Templates → Create)

Language for all: **English (en)**. Approval for transactional templates is usually instant.

| Name | Category | Body (EXACT — param order is load-bearing) |
| --- | --- | --- |
| `dmk_order_placed` | UTILITY | `Namaste {{1}}! Your DMK Mart order {{2}} (₹{{3}}, {{4}} items) is received and awaiting confirmation. We will update you shortly. Help: {{5}}` |
| `dmk_order_status` | UTILITY | `Namaste {{1}}! Your DMK Mart order {{2}} is now {{3}}. {{4}} Help: {{5}}` |
| `dmk_otp` | AUTHENTICATION | `{{1}} is your verification code for DMK Mart. It expires in {{2}} minutes.` — enable the **validity period** toggle → 10 minutes; footer: `Do not share this code with anyone.` |

Parameter slots filled by the code:

- order_placed → `[customerName, invoiceNo, amount("1,234"), itemCount, helpPhone]`
- order_status → `[customerName, invoiceNo, STATUS, extra, helpPhone]` — the code fills
  `extra` per status (DISPATCHED adds `Delivery OTP: …` when present, CANCELLED adds the
  refund line, etc.)
- otp → `[6-digit code, "10"]`

## 4. What works after setup

| Flow | Channel used |
| --- | --- |
| Order confirmation (checkout, waOptIn) | Cloud template `dmk_order_placed` → QR fallback |
| Order status change | Cloud template `dmk_order_status` → QR fallback |
| Forgot-password / login OTP | Cloud template `dmk_otp` (auth) → QR fallback |
| Admin manual sends, test send, edited order lists, manager heads-ups | Cloud free-form (24h window) → QR device → wa.me link |
| Trip dispatch campaigns | QR device (unchanged) |

**Free-form rule:** Meta only allows free-form texts to customers who messaged the
business number within the last 24 hours (error 131047 otherwise). Automatic flows are
unaffected because they use templates. The test send on `/admin/whatsapp` therefore
needs the recipient to message the business number first (or keep the QR device linked).

## 5. Number stuck on "already registered to another business portfolio"

A phone number can live on only ONE WhatsApp Business Account. If some provider/agency
or an old portfolio onboarded it to Cloud API, Meta blocks re-adding until it is
released. Fastest paths, in order:

1. **Check your own portfolios first** — business.facebook.com → Settings → Accounts →
   WhatsApp Accounts, in EVERY portfolio you can log into (old auto-created ones count).
2. **If an old provider holds it** (AiSensy / WATI / Interakt / MSG91 / Gupshup / an
   agency): ask them in writing — *"Please deregister [number] from WhatsApp Cloud API
   and set a new two-step verification PIN, then confirm."* Providers can do this
   without giving you admin access. Removing the number from their dashboard is NOT
   enough — it must be deregistered from Cloud API.
3. **Unknown/inaccessible portfolio** — Business Support Home → admin dispute chat with
   government ID + signed letterhead letter + business proof. Slow (days-weeks).
4. **Simplest** — use a different number (new SIM / spare office number). Never retry
   verification repeatedly: failures can lock the number for 3 days.

## 6. Costs (Meta India INR rate card)

Marketing ₹0.8631 · Utility ₹0.115 · Authentication ₹0.115 per delivered message ·
service replies free up to 1,000/month per number. At 10-20 order/OTP messages a day
the bill is roughly ₹70-90/month.

## 7. Rollback

Remove both `WHATSAPP_CLOUD_*` env vars and restart — everything silently reverts to
the QR-device-only behaviour. Nothing in the DB changes.
