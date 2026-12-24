#!/usr/bin/env bash
# ============================================================
#  DMK Mart B2B — Trip-Dispatch webhook SMOKE TEST (one paste)
#
#  WHAT IT DOES (100% safe — uses a fake route + fake town,
#  so ZERO real customers can ever be contacted):
#    1. Sends a trip.dispatched webhook with valid signature  -> expect queued:true
#    2. Sends the SAME event again                            -> expect duplicate:true
#    3. Sends the event with a WRONG signature                -> expect 401
#    4. Hits the poller cron endpoint with your CRON_SECRET   -> expect ok:true (or 503 msg)
#
#  HOW TO RUN — SSH into the Hostinger server, cd into the app
#  folder (the one containing .env), then:
#     bash scripts/trip-smoke-test.sh
#
#  Or run it from your laptop against production:
#     BASE_URL=https://b2b.dmkmart.com ERP_ENV_FILE=/dev/null bash scripts/trip-smoke-test.sh
#     (it will then ask you to paste ERP_WEBHOOK_SECRET / CRON_SECRET)
# ============================================================
set -u
BASE_URL="${BASE_URL:-http://localhost:3000}"
ENV_FILE="${ERP_ENV_FILE:-.env}"

get_var() { # get_var NAME  -> value from $ENV_FILE
  [ -f "$ENV_FILE" ] || { echo ""; return; }
  grep -E "^${1}=" "$ENV_FILE" | head -1 | cut -d= -f2- | tr -d '\r"'"'"'' | sed 's/[[:space:]]*$//'
}

SECRET="${ERP_WEBHOOK_SECRET_OVERRIDE:-$(get_var ERP_WEBHOOK_SECRET)}"
CRON="${CRON_SECRET_OVERRIDE:-$(get_var CRON_SECRET)}"

if [ -z "$SECRET" ]; then
  printf "Enter ERP_WEBHOOK_SECRET: "; read -r SECRET
fi
echo ""
echo "Target : $BASE_URL"
echo "Secret : ${SECRET:0:6}...${SECRET: -4} (len ${#SECRET})"
echo ""

STAMP=$(date +%s)
BODY='{"eventId":"smoke-'$STAMP'","firmId":"DMK","occurredAt":"'$(date +%Y-%m-%dT%H:%M:%S+05:30)'","trip":{"tripId":"smoke-'$STAMP'","tripNumber":"SMOKE-'$STAMP'","routeCode":"SMOKE-TEST-NO-ROUTE","routeName":"Smoke Test (not a real route)","warehouseCode":"PUNE","beltCode":"","status":"DISPATCHED","dispatchedAt":"'$(date +%Y-%m-%dT%H:%M:%S+05:30)'","vehicleNumber":"MH12 AB 1234","driverName":"Smoke Tester","expectedArrivalText":"today","towns":["__SMOKE_TEST_FAKE_TOWN__"]}}'

sign() { printf '%s' "$1" | openssl dgst -sha256 -hmac "$SECRET" -hex | sed 's/^.*= //'; }

FAIL=0

# ---- 1. valid dispatch ------------------------------------------------------
SIG=$(sign "$BODY")
R=$(curl -s -m 25 -X POST "$BASE_URL/api/webhooks/erp/trip-dispatched" \
  -H "Content-Type: application/json" -H "X-ERP-Event: trip.dispatched" \
  -H "X-ERP-Signature: sha256=$SIG" -d "$BODY" -w "\n%{http_code}")
CODE=$(echo "$R" | tail -1); JSON=$(echo "$R" | head -1)
echo "[1] valid dispatch  -> HTTP $CODE  $JSON"
echo "$JSON" | grep -q '"queued":true' || { echo "    ^^ FAIL: expected queued:true"; FAIL=1; }

# ---- 2. duplicate ------------------------------------------------------------
R=$(curl -s -m 25 -X POST "$BASE_URL/api/webhooks/erp/trip-dispatched" \
  -H "Content-Type: application/json" -H "X-ERP-Event: trip.dispatched" \
  -H "X-ERP-Signature: sha256=$SIG" -d "$BODY" -w "\n%{http_code}")
CODE=$(echo "$R" | tail -1); JSON=$(echo "$R" | head -1)
echo "[2] duplicate send  -> HTTP $CODE  $JSON"
echo "$JSON" | grep -q '"duplicate":true' || { echo "    ^^ FAIL: expected duplicate:true"; FAIL=1; }

# ---- 3. wrong signature ------------------------------------------------------
R=$(curl -s -m 25 -X POST "$BASE_URL/api/webhooks/erp/trip-dispatched" \
  -H "Content-Type: application/json" -H "X-ERP-Event: trip.dispatched" \
  -H "X-ERP-Signature: sha256=deadbeef" -d "$BODY" -w "\n%{http_code}")
CODE=$(echo "$R" | tail -1); JSON=$(echo "$R" | head -1)
echo "[3] bad signature   -> HTTP $CODE  $JSON"
[ "$CODE" = "401" ] || { echo "    ^^ FAIL: expected 401"; FAIL=1; }

# ---- 4. poller cron ----------------------------------------------------------
if [ -n "$CRON" ]; then
  R=$(curl -s -m 25 "$BASE_URL/api/cron/trip-poll?key=$CRON" -w "\n%{http_code}")
  CODE=$(echo "$R" | tail -1); JSON=$(echo "$R" | head -1)
  echo "[4] poller cron     -> HTTP $CODE  $JSON"
  case "$CODE" in
    200) echo "    OK" ;;
    401) echo "    FAIL: CRON_SECRET mismatch (server has different value)" ; FAIL=1 ;;
    503) echo "    INFO: poller disabled -> set ENABLE_TRIP_POLL=true + ERP_TRIP_EVENTS_URL env, restart" ;;
    *)   echo "    INFO: see message above" ;;
  esac
else
  echo "[4] poller cron     -> SKIPPED (no CRON_SECRET found; set env CRON_SECRET_OVERRIDE to test)"
fi

echo ""
if [ "$FAIL" = "0" ]; then
  echo "RESULT: ALL PASS — webhook auth + dedupe working. ERP can now push trips."
else
  echo "RESULT: FAILURES ABOVE."
  echo "  HTTP 503 -> ERP_WEBHOOK_SECRET not loaded: restart the app (pm2 restart <name>)"
  echo "  HTTP 401 -> secret here != secret in ERP env (compare both .env values)"
  echo "  HTTP 500 -> DB tables missing: run 'npx prisma db push' then restart"
  echo "  HTML/403 -> Hostinger edge browser-check eating POST: whitelist /api/* in hPanel"
fi
