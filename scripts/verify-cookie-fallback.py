#!/usr/bin/env python3
"""Verify the dmk_sess cookie fallback on production.

Bug: the 30-day page-gate cookie outlived the sessionStorage token, so a
returning buyer passed the page gate but every /api/products call 401'd and
the catalog crashed ("A.products is not iterable").
Fix: customerFromReq falls back to the dmk_sess cookie.

Checks:
  A) login works, /api/auth/session sets the dmk_sess cookie
  B) /api/products with COOKIE ONLY (no x-customer-token header) → 200 + products
  C) same for /api/catalog (cookie only) → 200 + tops/brands arrays
  D) /api/products with NO identity at all → still 401 (anonymous gate intact)
  E) a GARBAGE cookie → still 401 (the fallback verifies, it does not trust)
"""
import json, sys, urllib.request, urllib.error

BASE = "https://b2b-dmk-mart.vercel.app"
rows = json.load(open("/home/z/my-project/scripts/customer-master-rows.json"))
phone, password = next(
    (r.get("Mobile Phone"), r.get("Store Plain Password"))
    for r in rows
    if r.get("Mobile Phone") == "8669141645"
)

def call(path, headers=None, method="GET"):
    req = urllib.request.Request(BASE + path, headers=headers or {}, method=method)
    try:
        res = urllib.request.urlopen(req, timeout=30)
        body = json.loads(res.read().decode())
        return res.status, body, res.headers
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read().decode() or "{}"), e.headers

# A) login → token, then session route → dmk_sess cookie
st, body, _ = call("/api/auth/login", {"content-type": "application/json"}, "POST")
# login needs the body in the request — redo properly
req = urllib.request.Request(
    BASE + "/api/auth/login",
    data=json.dumps({"identifier": phone, "password": password}).encode(),
    headers={"content-type": "application/json"}, method="POST",
)
res = urllib.request.urlopen(req, timeout=30)
login = json.loads(res.read().decode())
token = login.get("token") or login.get("customer", {}).get("token")
assert token, f"login failed: {login}"
print(f"A1 login OK (token {len(token)} chars)")

req = urllib.request.Request(BASE + "/api/auth/session", data=b"", headers={"x-customer-token": token}, method="POST")
res = urllib.request.urlopen(req, timeout=30)
set_cookie = res.headers.get("set-cookie", "")
sess = next((c.split("=", 1)[1].split(";")[0] for c in set_cookie.split(", dmk_sess=") if c.strip().startswith("dmk_sess=")), None)
if not sess:
    import re
    m = re.search(r"dmk_sess=([^;]+)", set_cookie)
    sess = m.group(1) if m else None
assert sess, "no dmk_sess cookie set"
print(f"A2 dmk_sess cookie set ({len(sess)} chars) — same token as the page gate")

# B) products with COOKIE ONLY — the exact bug scenario (30-day cookie, dead session storage)
st, body, _ = call("/api/products?limit=12&flag=deal", {"cookie": f"dmk_sess={sess}"})
n = len(body.get("products", [])) if isinstance(body, dict) else 0
ok_b = st == 200 and n > 0
print(f"B products?flag=deal cookie-only -> {st}, {n} products  {'PASS' if ok_b else 'FAIL'}")

st2, body2, _ = call("/api/products?page=1&limit=24&sort=relevance", {"cookie": f"dmk_sess={sess}"})
n2 = len(body2.get("products", [])) if isinstance(body2, dict) else 0
ok_b2 = st2 == 200 and n2 > 0
print(f"B2 products?sort=relevance cookie-only -> {st2}, {n2} products  {'PASS' if ok_b2 else 'FAIL'}")

# C) catalog with cookie only
stc, bodyc, _ = call("/api/catalog", {"cookie": f"dmk_sess={sess}"})
ok_c = stc == 200 and isinstance(bodyc.get("tops"), list) and isinstance(bodyc.get("brands"), list)
print(f"C catalog cookie-only -> {stc}, tops={len(bodyc.get('tops', []))}, brands={len(bodyc.get('brands', []))}  {'PASS' if ok_c else 'FAIL'}")

# D) anonymous must stay 401
std, bodyd, _ = call("/api/products?limit=12&flag=deal")
ok_d = std == 401
print(f"D products no-identity -> {std}  {'PASS' if ok_d else 'FAIL'} (anonymous gate intact)")

# E) garbage cookie must stay 401
ste, bodye, _ = call("/api/products?limit=12&flag=deal", {"cookie": "dmk_sess=1.999.deadbeefdeadbeefdeadbeefdeadbeef"})
ok_e = ste == 401
print(f"E products garbage-cookie -> {ste}  {'PASS' if ok_e else 'FAIL'} (fallback verifies the HMAC)")

results = [ok_b, ok_b2, ok_c, ok_d, ok_e]
print("\n" + ("ALL PASS" if all(results) else f"FAILURES: {results.count(False)}"))
sys.exit(0 if all(results) else 1)
