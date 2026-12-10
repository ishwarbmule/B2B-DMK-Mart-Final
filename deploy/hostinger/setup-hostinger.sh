#!/usr/bin/env bash
# DMK Mart — one-shot Hostinger VPS preparation (Ubuntu 22.04/24.04).
# Run as root ON THE VPS:  bash setup-hostinger.sh
set -euo pipefail

echo "== 1/5 Node.js 20 LTS =="
if command -v node >/dev/null 2>&1 && [[ "$(node -v)" == v20* ]]; then
  echo "node $(node -v) already present"
else
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi
node -v

echo "== 2/5 build tools + nginx + certbot =="
apt-get update -y
apt-get install -y git nginx certbot python3-certbot-nginx build-essential

echo "== 3/5 PM2 =="
npm i -g pm2 || true
pm2 -v

echo "== 4/5 swap (protects the Next build on small VPS plans) =="
if ! sudo swapon --show | grep -q '/swapfile'; then
  fallocate -l 2G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=2048
  chmod 600 /swapfile
  mkswap /swapfile && swapon /swapfile
  grep -q '/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  echo "2GB swap enabled"
else
  echo "swap already enabled"
fi

echo "== 5/5 firewall (SSH + web) =="
if command -v ufw >/dev/null 2>&1; then
  ufw allow OpenSSH || true
  ufw allow 80/tcp || true
  ufw allow 443/tcp || true
  yes | ufw enable || true
fi

echo
echo "Server ready. Next: clone the repo, drop in the provided .env, then:"
echo "  npm ci && npx prisma generate && npm run build"
echo "  pm2 start ecosystem.config.cjs && pm2 save && pm2 startup"
