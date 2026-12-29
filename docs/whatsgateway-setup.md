# WhatsGateway — Setup Guide (DMK Mart B2B) — NO subdomain edition

The WebotApp WhatsGateway app is DMK Mart's **main WhatsApp engine**. It runs as a
separate pm2 app on the same Hostinger VPS, reachable **only inside the server**
(`http://127.0.0.1:3001`) — **no subdomain, no nginx changes, no SSL, no DNS**.
Nothing about it is visible from the internet.

The QR linking happens **inside the website's admin panel**
(`https://b2b.dmkmart.com/admin/whatsapp`) — exactly like the old QR device:
press **Start session** → the QR appears on the page → scan it with the business
phone. The panel pulls the QR live from the gateway's REST API.

```
Customer flows:  Meta Cloud API (optional, if env set) → WhatsGateway REST → wa.me link
```

---

## 0. What was already done in the code (pushed to git)

- `src/lib/whatsapp.ts` — WhatsApp sends go through the gateway REST API
  (`X-API-Key`). It now also **creates the session** and **fetches the live QR**
  from the gateway, so linking never leaves the admin panel.
- `src/app/admin/whatsapp/page.tsx` — shows the QR inline, start/logout session,
  test send. The "open dashboard" button only appears if the gateway has a public
  URL (it doesn't in this setup).
- `deploy/hostinger/ecosystem-wa-gateway.cjs` — pm2 config for the gateway.
- `deploy/hostinger/nginx-wa-gateway.conf` — kept for the OPTIONAL future
  subdomain; **not used** in this setup.

New env vars (add to the website's `.env` on the server):

```
WHATSAPP_GATEWAY_URL=http://127.0.0.1:3001
WHATSAPP_GATEWAY_API_KEY=ak_xxxxxxxxxxxxxxxx     # one-time: via SSH tunnel (step 4)
WHATSAPP_GATEWAY_SESSION=dmkmart                 # auto-created on first "Start session"
```

With these missing, the site behaves safely: WhatsApp events are logged and skipped
(checkout / status / OTP flows never break).

---

## 1. The gateway database (done)

The user already created a **separate Neon project** for the gateway:

```
postgresql://neondb_owner:npg_…@ep-late-cloud-bou4xm20-pooler.c-11.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require
```

A separate project is even cleaner than a second database — zero chance of table
collisions with the website's database. This string goes ONLY into the gateway's
`.env` (step 3). The website's own `DATABASE_URL` stays untouched.

## 2. DNS — nothing to do

The `wa` A-record that was added is harmless; you can delete it or leave it. No
nginx file is created, no certbot runs — the main site config
(`/etc/nginx/sites-available/dmkmart`) is never touched.

## 3. Install the gateway on the VPS

Upload `whats-gateway-v1.5.6-source-code.zip` to `/var/www/` (scp / FileZilla), then:

```bash
ssh root@<VPS-IP>

cd /var/www
unzip whats-gateway-v1.5.6-source-code.zip -d whats-gateway
cd whats-gateway
npm install                      # ~3-5 min

cp .env.example .env
nano .env                        # set the values below
```

`.env` values that matter (everything else can stay default):

```
PORT="3001"
NODE_ENV="production"
HOSTNAME="127.0.0.1"
DATABASE_URL="<the new Neon project string from step 1>"
AUTH_SECRET="<output of: openssl rand -base64 32>"
BASE_URL="http://127.0.0.1:3001"
NEXTAUTH_URL="http://127.0.0.1:3001"
AUTH_TRUST_HOST="true"
NEXT_PUBLIC_APP_URL="http://127.0.0.1:3001"
NEXT_PUBLIC_API_URL="http://127.0.0.1:3001/api"
NEXT_PUBLIC_ALLOW_INDEXING="false"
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
curl -I http://127.0.0.1:3001    # 200/307 = alive
```

(The gateway auto-creates its tables in the new Neon database on first boot.)

## 4. One-time setup screen — via a 5-minute SSH tunnel (NO server changes)

The gateway dashboard is needed exactly ONCE: activate the license, change the
admin password, generate the API key. From YOUR OWN PC (PowerShell / terminal —
keep this window open):

```
ssh -N -L 3001:127.0.0.1:3001 root@82.180.143.116
```

Then open in your browser: **http://localhost:3001**

1. **Install wizard** (first visit) → license `WEBOT-REG-3446-5A79-8C27`.
2. Log in `admin@example.com / admin123` → **change the password immediately**.
3. **Profile → API key → Generate** → copy the `ak_…` key NOW (shown once).
4. Close the tunnel window (Ctrl+C). Done — the dashboard is not needed again
   (sessions, QR, sends all happen from the website admin panel).

## 5. Connect the website to the gateway

On the VPS:

```bash
cd /root/dmk-mart && git pull origin main    # brings the QR-in-admin-panel code
nano .env                                     # add the three WHATSAPP_GATEWAY_* lines
npm ci && npm run build:hostinger && pm2 restart dmk-mart
```

## 6. Link the number — from the admin panel (like the old QR device)

1. Open **https://b2b.dmkmart.com/admin/whatsapp**.
2. Press **Start session** — within 5–15 s the QR appears on the page
   (the session `dmkmart` is created on the gateway automatically).
3. On the **new business phone**: WhatsApp → Settings → **Linked devices** →
   Link a device → scan the QR on the page. The QR refreshes itself; if it
   expires press **Refresh**.
4. The badge turns green (**Connected**) and the test send unlocks.
5. **Send test message** to your own phone — it arrives from the new number.

Keep that phone powered on and online — it is a linked device, exactly like the
old QR setup. Only ONE number is linked at a time, only to this gateway.

## 7. Verify end-to-end

1. Admin → WhatsApp → badge green, phone number shown.
2. Test send arrives from the new number.
3. Place a test order (or change a status) → customer notification goes out
   through the gateway.
4. Trip dispatch campaign → sends through the gateway as before.

## 8. Cleanup of the old QR device

- Unlink the old device from the previous phone (WhatsApp → Linked Devices →
  "DMK Mart CRM" → unlink) so the same number is never linked in two places.
- The leftover `whatsapp_auth/` folder in `/root/dmk-mart` can be deleted.

## 9. Advanced gateway tools (optional, any time later)

Chat inbox, broadcast campaigns, scheduler, auto-replies live in the gateway
dashboard — reachable any time with the same 1-line tunnel from step 4. If one
day you want it permanently online, the prepared subdomain files are ready
(`deploy/hostinger/nginx-wa-gateway.conf` + the DNS record) — but nothing
requires it.

| Feature | Where | Notes |
| --- | --- | --- |
| Order placed / status / OTP (automatic) | website → gateway | unchanged behaviour, via REST |
| Manual sends + test send | Admin → WhatsApp / Orders / Customers | via gateway |
| Chat inbox | tunnel → gateway dashboard → Chat | read/reply from the number |
| Broadcast campaigns | tunnel → gateway dashboard → Broadcast | anti-ban delays 10–30 s — OPTED-IN customers only |
| Scheduled messages | tunnel → gateway dashboard → Scheduler | TZ = Asia/Kolkata |
| Auto-reply bot | tunnel → gateway dashboard → Auto reply | keyword replies |
| Webhooks | tunnel → gateway dashboard → Webhooks | forward incoming messages |

## 10. Rollback

Remove the three `WHATSAPP_GATEWAY_*` env vars and restart the website — WhatsApp
events are then logged and skipped (no crash). The gateway app itself can stay
running or be stopped with `pm2 stop wa-gateway`. The website never depends on it
being up.
