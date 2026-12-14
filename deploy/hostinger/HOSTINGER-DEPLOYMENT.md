# DMK Mart — Go Live on the Hostinger Server

This kit moves the website from Vercel to **the same Hostinger server that runs
the ERP database**. The ERP database is not touched — the app reads it
read-only, exactly like today, just over `localhost` instead of the public
hostname.

## What runs where (after this move)

| Piece | Where | Notes |
|---|---|---|
| Website (Next.js) | Hostinger VPS, Node 20 + PM2 on port 3000 | Nginx + free SSL in front |
| Website database | **Neon Postgres — unchanged** | Same live orders/customers/catalog as today. Do NOT move it to Hostinger MySQL — that database belongs to the ERP and is read-only for this app. |
| ERP MySQL | Same Hostinger server | App connects via `ERP_MYSQL_HOST="localhost"` |
| Product / godown images | Cloudinary | unchanged |
| Daily 05:00 IST ERP deep sync | server crontab | replaces the Vercel cron |

> **Plan requirement:** Next.js needs a real Node.js process — it cannot run on
> Hostinger *shared/business* (PHP) hosting. You need a **Hostinger VPS** plan
> (2 GB RAM recommended; 1 GB works with the swap step below). If your ERP
> already runs on a VPS, the website can live on that same machine.

## Using the Hostinger builder panel (git → build → publish)

If you deploy by pointing the panel at the GitHub repo instead of the manual
PM2 steps below, set the panel like this — the **default Runtime (Bun) will
still fail the build**, so switching Runtime to Node.js 22 is the one setting
that matters:

| Panel setting | Set it to | Why |
|---|---|---|
| Runtime | **Node.js 22** (NOT Bun) | Next.js 16's Turbopack spawns a `node` child process for the Tailwind v4 PostCSS pipeline; under the Bun runtime that child dies instantly and the build panics (`node process exited before we could connect`). Node 22 is also what PM2/nginx docs below assume. |
| Build command | `npm run build` (the default — it now uses `--webpack`) | Since 2026-12-14 the default `build` script itself runs `next build --webpack`: the CSS pipeline runs in-process, no spawned child, no panic, and it still produces the standalone output. No panel override needed anymore. (`build:hostinger` is kept as an identical alias.) |
| Start command | `npm start` (runs `node .next/standalone/server.js` on port 3000) | The old `start` used Bun; it now uses plain Node so it works with the Node runtime. |
| Output directory | `.next` (panel default) | fine — the build copies static assets into `.next/standalone/` itself |
| Environment | load from `.env` (already supported — your log shows it) | keep the same `.env` file you filled in |

One-time checklist if the build still dies on a 1 GB VPS: add swap
(`fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile`)
— builds are memory-hungry and OOM kills look like random process deaths.
Also ignore `npm audit` warnings during install — they do not block the build.

## The provided files

| File | What it is |
|---|---|
| `.env` | Production environment. Real values already filled in (ERP MySQL, admin login, Cloudinary cloud). **7 values say `COPY FROM VERCEL`** — copy them from Vercel → your project → Settings → Environment Variables (open each row → copy). |
| `ecosystem.config.cjs` | PM2 process config (auto-restart, memory guard, logs) |
| `nginx-dmkmart.conf` | Reverse-proxy site config |
| `setup-hostinger.sh` | One-shot server preparation script |

## Step-by-step

### 1. Point the domain (can be done last)
In your domain's DNS, add an **A record** → the VPS IPv4 address
(hPanel → VPS → also shows the IP). You can keep `b2b-dmk-mart.vercel.app`
running in parallel until the switchover — nothing breaks.

### 2. Prepare the server (once)
```bash
ssh root@<VPS-IP>
bash setup-hostinger.sh          # Node 20, PM2, build tools, optional swap
```

### 3. Get the code
```bash
cd /root && git clone https://github.com/ishwarbmule/B2B-DMK-Mart-Final.git dmk-mart
cd dmk-mart
```
(A private repo asks for a GitHub username + Personal Access Token —
generate one with the `repo` scope.)

### 4. Drop in the .env
Upload the provided `.env` into the project root (`/root/dmk-mart/.env`),
then edit it on the server:
```bash
nano /root/dmk-mart/.env         # fill the 7 "COPY FROM VERCEL" values
chmod 600 .env
```
Copy the values from **Vercel → Project → Settings → Environment Variables**.
They must match **exactly** — especially `ADMIN_AUTH_SECRET` and
`CUSTOMER_AUTH_SECRET`, otherwise existing session links stop working.

### 5. Build and start
```bash
npm ci
npx prisma generate
npm run build                    # ~3-5 min; produces .next/standalone
pm2 start ecosystem.config.cjs
pm2 save && pm2 startup          # auto-start on reboot
curl -I http://127.0.0.1:3000    # should answer 200/307
```

### 6. Nginx + SSL
```bash
cp nginx-dmkmart.conf /etc/nginx/sites-available/dmkmart
nano /etc/nginx/sites-available/dmkmart   # set server_name your-domain.in
ln -s /etc/nginx/sites-available/dmkmart /etc/nginx/sites-enabled/
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx
apt install -y certbot python3-certbot-nginx
certbot --nginx -d your-domain.in           # free HTTPS, auto-renews
```

### 7. ERP database on the same server
The provided `.env` already sets `ERP_MYSQL_HOST="localhost"`. If the ERP sync
ever reports a connection error, check:
- hPanel → **Remote MySQL** — the sync user must be allowed (it already is for
  `%` / your old IPs; localhost connections use the same user).
- If `localhost` is refused, swap the commented line back to the public
  hostname `srv844.hstgr.io` and rebuild — that path keeps working as today.

The app **never writes** to the ERP database — every query is guard-checked to
SELECT/SHOW/DESCRIBE only (unchanged behaviour, now with zero network hops).

### 8. Daily ERP sync cron (replaces Vercel cron)
```bash
crontab -e
# 05:00 AM IST daily deep sync — key is the CRON_SECRET from .env:
30 23 * * * curl -fsS "http://127.0.0.1:3000/api/cron/erp-sync?key=PUT_CRON_SECRET_HERE" > /var/log/dmk-cron.log 2>&1
```
(23:30 server time = 05:00 IST only if the server runs on UTC — check with
`date`; if the server uses IST, write `0 5 * * *` instead.)

### 9. After DNS switches to the new server
1. Edit `.env`: `NEXT_PUBLIC_SITE_URL="https://your-domain.in"`
2. `npm run build && pm2 restart dmk-mart`
3. Log in to Admin → Settings and update any absolute URLs there if present.
4. Only after a full day of smooth running, pause the Vercel project
   (Vercel → Project → Settings → General → Pause) so the two copies never
   take orders in parallel.

## Quick troubleshooting

| Symptom | Fix |
|---|---|
| `pm2 logs dmk-mart` shows `DATABASE_URL` error | The 7 COPY-FROM-VERCEL values aren't filled yet |
| Admin login rejects the real password | `ADMIN_PASSWORD`/`ADMIN_AUTH_SECRET` differ from Vercel's — copy exactly |
| Buyers get logged out | `CUSTOMER_AUTH_SECRET` differs from Vercel's |
| ERP sync errors: `ER_HOST_NOT_PRIVILEGED` | Switch `ERP_MYSQL_HOST` to the public hostname (section 7) |
| Build killed mid-way | Out of memory — run the swap step in `setup-hostinger.sh` |
| Site loads but images break | Cloudinary key/secret missing — copy from Vercel |

## Same code, two hosts
The repository keeps deploying to Vercel on every `git push`. The Hostinger
server does NOT auto-update — after pulling new code there, run:
```bash
cd /root/dmk-mart && git pull && npm ci && npm run build && pm2 restart dmk-mart
```
(Save that as `update.sh` in the project root when you're happy with it.)
