# WhatsGateway — Setup Guide (DMK Mart B2B)

The WebotApp WhatsGateway app is now DMK Mart's **main WhatsApp engine**. It runs as a
separate pm2 app on the same Hostinger VPS, behind **https://wa.dmkmart.com**. The old
in-process Baileys QR device was removed from the website code — the site now calls the
gateway's REST API (`X-API-Key`) for every WhatsApp message (order placed, status,
OTP, manual sends, trip campaigns).

```
Customer flows:  Meta Cloud API (optional, if env set) → WhatsGateway REST → wa.me link
```

---

## 0. What was already done in the code (pushed to git)

- `src/lib/whatsapp.ts` — rewritten: WhatsApp sends go through the gateway REST API
  (same public function signatures, so order flows / trip campaigns / admin UI needed
  no logic changes). The Baileys socket, QR generation and `whatsapp_auth/` storage
  are gone from the website process.
- `src/app/admin/whatsapp/page.tsx` — rebuilt as a **WhatsApp Gateway** panel:
  session health badge, "Open gateway dashboard" button, start/logout session,
  test send.
- `deploy/hostinger/nginx-wa-gateway.conf` — the subdomain server block.
- `deploy/hostinger/ecosystem-wa-gateway.cjs` — pm2 config for the gateway.

New env vars (add to the website's `.env` on the server):

```
WHATSAPP_GATEWAY_URL=https://wa.dmkmart.com
WHATSAPP_GATEWAY_API_KEY=ak_xxxxxxxxxxxxxxxx     # generated in the gateway dashboard
WHATSAPP_GATEWAY_SESSION=dmkmart                 # session name you will create
```

With these missing, the site behaves safely: WhatsApp events are logged and skipped
(checkout / status / OTP flows never break).

---

## 1. Create the gateway database in the EXISTING Neon project (2 minutes)

The gateway gets its **own database inside the same Neon project** — sharing the
website's `neondb` is dangerous (the gateway's install would try to create tables with
the same names as the site's tables, e.g. `users`, `sessions`, and could alter them).

1. Open <https://console.neon.tech> → your project.
2. Open the **SQL Editor** and run:
   ```sql
   CREATE DATABASE wagateway;
   ```
3. The gateway `DATABASE_URL` = your existing connection string with ONLY the database
   name changed: `.../neondb?sslmode=require...` → `.../wagateway?sslmode=require...`
   (same host, same user, same password — nothing else changes).

> If `CREATE DATABASE` is refused by the plan, fallback: keep the same DB but append
> `&schema=wagateway` to the connection string — Prisma then puts all gateway tables
> into a separate Postgres schema and no table names collide.

## 2. DNS subdomain (one record — b2b.dmkmart.com is untouched)

A subdomain is just one extra DNS record on the domain you already own:

1. hPanel (where dmkmart.com is managed) → **Domains → dmkmart.com → DNS Zone**.
2. Look at the existing record for `b2b` — copy the same IPv4 address.
3. **Add record**: Type `A`, Name/Host `wa`, Points to the SAME VPS IPv4, TTL default.
4. Wait 5–30 minutes for propagation (check: `ping wa.dmkmart.com`).

## 3. Install the gateway on the VPS

```bash
ssh root@<VPS-IP>

# upload the zip (or wget it) and extract
mkdir -p /var/www/whats-gateway
cd /var/www/whats-gateway
unzip /root/whats-gateway-v1.5.6-source-code.zip -d .
npm install                      # ~3-5 min

cp .env.example .env
nano .env                        # set the values below
```

`.env` values that matter (everything else can stay default):

```
PORT="3001"
DATABASE_URL="<your existing Neon string with /neondb changed to /wagateway>"
AUTH_SECRET="<openssl rand -base64 32>"
BASE_URL="https://wa.dmkmart.com"
NEXTAUTH_URL="https://wa.dmkmart.com"
NEXT_PUBLIC_APP_URL="https://wa.dmkmart.com"
NODE_ENV="production"
HOSTNAME="127.0.0.1"
NEXT_PUBLIC_ALLOW_INDEXING="false"     # keep the panel out of Google
NEXT_PUBLIC_SWAGGER_USERNAME="admin"
NEXT_PUBLIC_SWAGGER_PASSWORD="<new password, not admin123>"
BAILEYS_LOG_LEVEL="error"
TZ="Asia/Kolkata"
LOCALE="en-US"
ENABLE_RATE_LIMITING="true"
```

Build and start:

```bash
npm run build                    # needs the swap file — the main app already created it
cp /root/dmk-mart/deploy/hostinger/ecosystem-wa-gateway.cjs ./ecosystem.config.cjs
pm2 start ecosystem.config.cjs && pm2 save
pm2 logs wa-gateway --lines 20   # should end with the server listening on 3001
```

(The gateway auto-creates its tables in `wagateway` on first boot.)

## 4. Nginx + SSL for the subdomain

```bash
cp /root/dmk-mart/deploy/hostinger/nginx-wa-gateway.conf /etc/nginx/sites-available/wa-gateway
ln -s /etc/nginx/sites-available/wa-gateway /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
certbot --nginx -d wa.dmkmart.com       # free SSL, auto-renews
```

## 5. One-time gateway setup in its dashboard

Open **https://wa.dmkmart.com**:

1. **Install wizard** (first visit) → enter license key `WEBOT-REG-3446-5A79-8C27`
   → it verifies with lab.webotapp.com and finishes setup.
2. Log in with the default `admin@example.com / admin123` → **immediately change the
   password** (Profile → password) to a strong one.
3. **Sessions → Add** → name it exactly `dmkmart` → a QR appears.
4. Scan it with the **new business number's phone**: WhatsApp → Settings →
   **Linked Devices** → Link a device → scan. Keep the phone powered/online like any
   linked device.
5. **Profile → API key → Generate** → copy the `ak_…` key NOW (it is shown once).
6. In the WEBSITE's `.env` add:
   ```
   WHATSAPP_GATEWAY_URL=https://wa.dmkmart.com
   WHATSAPP_GATEWAY_API_KEY=ak_…      # the key from step 5
   WHATSAPP_GATEWAY_SESSION=dmkmart
   ```
   Then:
   ```bash
   cd /root/dmk-mart && git pull origin main && npm run build:hostinger && pm2 restart all
   ```

## 6. Verify end-to-end

1. Website **Admin → WhatsApp** → badge turns green ("Connected"), session `dmkmart`.
2. **Send test message** → your own phone receives it from the new number.
3. Place a test order (or change a status) → the customer notification arrives
   through the gateway.
4. Trip dispatch campaign → sends through the gateway as before.

## 7. Cleanup of the old QR device (after step 6 works)

- The old linked device on the previous number: unlink it from that phone
  (WhatsApp → Linked Devices → the "DMK Mart CRM" device → unlink). The server's
  leftover `whatsapp_auth/` folder in `/root/dmk-mart` can be deleted — it is unused.
- Optional env cleanup: none needed — the site no longer starts any WhatsApp socket.

## 8. Auto-messaging features you now have

| Feature | Where | Notes |
| --- | --- | --- |
| Order placed / status / OTP (automatic) | website → gateway | unchanged behaviour, now via REST |
| Manual sends + test send | Admin → WhatsApp / Orders / Customers | via gateway |
| Chat inbox | gateway dashboard → Chat | read/reply from the new number |
| Broadcast campaigns | gateway dashboard → Broadcast | anti-ban random delays 10–30s — use OPTED-IN customers only |
| Scheduled messages | gateway dashboard → Scheduler | TZ = Asia/Kolkata |
| Auto-reply bot | gateway dashboard → Auto reply | keyword replies, whitelist/blacklist |
| Webhooks | gateway dashboard → Webhooks | forward incoming messages to any URL |

## 9. Rollback

Remove the three `WHATSAPP_GATEWAY_*` env vars and restart the website — WhatsApp
events are then logged and skipped (no crash). The gateway app itself can stay running
or be stopped with `pm2 stop wa-gateway`. The website never depends on it being up.
