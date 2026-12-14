#!/bin/bash
# Production admin API helper — token cached in /tmp/prod_token
BASE="https://b2b-dmk-mart.vercel.app"
if [ -z "$1" ]; then echo "usage: prod-api.sh <path>"; exit 1; fi
TOKEN_FILE="/tmp/prod_token"
if [ ! -s "$TOKEN_FILE" ]; then
  T=$(curl -s -X POST "$BASE/api/admin/login" -H "Content-Type: application/json" \
      -d '{"loginId":"B2B DMK Mart","password":"1234"}' | python3 -c "import json,sys;d=json.load(sys.stdin);print(d.get('token') or d.get('data',{}).get('token') or '')")
  echo -n "$T" > "$TOKEN_FILE"
fi
T=$(cat "$TOKEN_FILE")
curl -s "$BASE$1" -H "Authorization: Bearer $T" -H "x-admin-token: $T"
