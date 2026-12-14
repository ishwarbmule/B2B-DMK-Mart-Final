#!/bin/bash
# One-shot e2e verification of the store-photos feature against a live dev server.
set -u
cd /home/z/my-project

# ── start dev server ──
npm run dev > /tmp/dev.log 2>&1 &
DEVPID=$!
up=0
for i in $(seq 1 60); do
  code=$(curl -s -o /dev/null -w "%{http_code}" http://localhost:3000/ 2>/dev/null)
  if [ "$code" != "000" ]; then up=1; echo "SERVER UP after ${i}0s-ish (http $code)"; break; fi
  sleep 5
done
if [ "$up" != "1" ]; then echo "SERVER FAILED TO START"; tail -20 /tmp/dev.log; exit 1; fi

BASE=http://localhost:3000
PNG_B64="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
echo "$PNG_B64" | base64 -d > /tmp/p1.png
cp /tmp/p1.png /tmp/p2.png; cp /tmp/p1.png /tmp/p3.png; cp /tmp/p1.png /tmp/p4.png; cp /tmp/p1.png /tmp/p5.png; cp /tmp/p1.png /tmp/p6.png; cp /tmp/p1.png /tmp/p7.png
echo "plain text not an image" > /tmp/bad.txt

PASS=0; FAIL=0
chk() { # chk <label> <expected> <actual>
  if [ "$2" = "$3" ]; then PASS=$((PASS+1)); echo "PASS  $1"; else FAIL=$((FAIL+1)); echo "FAIL  $1  expected=[$2] actual=[$3]"; fi
}
has() { # has <label> <needle> <haystack-file>
  if rg -q "$2" "$3"; then PASS=$((PASS+1)); echo "PASS  $1"; else FAIL=$((FAIL+1)); echo "FAIL  $1  missing=[$2]"; fi
}

PHONE_JSON=9711000011
PHONE_MULTI=9711000012

echo "── 0. cleanup leftovers from a previous run ──"
node -e "
const {PrismaClient}=require('@prisma/client');
const p=new PrismaClient();
(async()=>{
  for (const ph of ['$PHONE_JSON','$PHONE_MULTI','9711000013','9711000015']) {
    try { await p.customer.deleteMany({where:{phone:ph}}); } catch {}
  }
  await p.\$disconnect();
  console.log('cleaned');
})()
"

echo "── 1. JSON signup without photos ──"
curl -s -X POST $BASE/api/auth/register -H 'content-type: application/json' -d "{\"name\":\"Test Json\",\"shopName\":\"Json Store\",\"phone\":\"$PHONE_JSON\",\"password\":\"secret123\",\"customerType\":\"RETAILER\",\"city\":\"SUPA\",\"pincode\":\"413809\",\"lat\":18.3,\"lng\":74.5,\"geoSource\":\"MAP\"}" > /tmp/r1.json
has "json register ok" '"ok":true' /tmp/r1.json

echo "── 2. multipart signup WITH photos (no Cloudinary creds in sandbox → account still created) ──"
curl -s -X POST $BASE/api/auth/register \
  -F "name=Test Multi" -F "shopName=Multi Store" -F "phone=$PHONE_MULTI" -F "password=secret123" \
  -F "customerType=RETAILER" -F "city=SUPA" -F "pincode=413809" -F "lat=18.3" -F "lng=74.5" -F "geoSource=MAP" \
  -F "photos=@/tmp/p1.png" -F "photos=@/tmp/p2.png" > /tmp/r2.json
has "multipart register still ok" '"ok":true' /tmp/r2.json
has "multipart warning surfaced" 'could not be uploaded' /tmp/r2.json
has "multipart photos count 0" '"photos":0' /tmp/r2.json

echo "── 3. multipart signup with 7 photos → 400 cap ──"
code=$(curl -s -o /tmp/r3.json -w "%{http_code}" -X POST $BASE/api/auth/register \
  -F "name=Cap Test" -F "shopName=Cap Store" -F "phone=9711000013" -F "password=secret123" \
  -F "customerType=RETAILER" -F "city=SUPA" -F "pincode=413809" -F "lat=18.3" -F "lng=74.5" \
  -F "photos=@/tmp/p1.png" -F "photos=@/tmp/p2.png" -F "photos=@/tmp/p3.png" -F "photos=@/tmp/p4.png" -F "photos=@/tmp/p5.png" -F "photos=@/tmp/p6.png" -F "photos=@/tmp/p7.png")
chk "7 photos rejected 400" "400" "$code"
has "cap message" 'up to 6 store photos' /tmp/r3.json

echo "── 4. multipart with non-image → 400 ──"
code=$(curl -s -o /tmp/r4.json -w "%{http_code}" -X POST $BASE/api/auth/register \
  -F "name=Bad Type" -F "shopName=Bad Store" -F "phone=9711000014" -F "password=secret123" \
  -F "customerType=RETAILER" -F "city=SUPA" -F "pincode=413809" -F "lat=18.3" -F "lng=74.5" \
  -F "photos=@/tmp/bad.txt;type=text/plain")
chk "bad type rejected 400" "400" "$code"
has "type message" 'unsupported type' /tmp/r4.json

echo "── 5. multipart without photos → account created (storePhotos []) ──"
curl -s -X POST $BASE/api/auth/register \
  -F "name=Test Clean" -F "shopName=Clean Store" -F "phone=9711000015" -F "password=secret123" \
  -F "customerType=RETAILER" -F "city=SUPA" -F "pincode=413809" -F "lat=18.3" -F "lng=74.5" -F "geoSource=MAP" > /tmp/r5.json
has "multipart no-photo register ok" '"ok":true' /tmp/r5.json

echo "── 6. customer login + store-photos CRUD (approve the account first — site rule) ──"
node -e "
const {PrismaClient}=require('@prisma/client');
const p=new PrismaClient();
p.customer.update({where:{phone:'$PHONE_JSON'},data:{status:'APPROVED',approvedAt:new Date(),approvedBy:'Test'}}).then(()=>{console.log('approved');process.exit(0)}).catch(e=>{console.log('ERR',e.message);process.exit(1)})
"
curl -s -X POST $BASE/api/auth/login -H 'content-type: application/json' -d "{\"identifier\":\"$PHONE_JSON\",\"password\":\"secret123\"}" > /tmp/login.json
CTOKEN=$(python3 -c "import json;print(json.load(open('/tmp/login.json')).get('token',''))")
[ -n "$CTOKEN" ] && { PASS=$((PASS+1)); echo "PASS  customer login token"; } || { FAIL=$((FAIL+1)); echo "FAIL  customer login"; cat /tmp/login.json; }

code=$(curl -s -o /tmp/g1.json -w "%{http_code}" $BASE/api/account/store-photos -H "x-customer-token: $CTOKEN")
chk "GET photos 200" "200" "$code"; has "GET photos empty" '"photos":\[\]' /tmp/g1.json

code=$(curl -s -o /tmp/p1r.json -w "%{http_code}" -X POST $BASE/api/account/store-photos -H "x-customer-token: $CTOKEN" -F "photos=@/tmp/p1.png")
chk "POST photo without creds 502" "502" "$code"

code=$(curl -s -o /tmp/d1.json -w "%{http_code}" -X DELETE $BASE/api/account/store-photos -H "x-customer-token: $CTOKEN" -H 'content-type: application/json' -d '{"url":"https://res.cloudinary.com/somecloud/image/upload/v1/dmk-mart/customers/ghost.jpg"}')
chk "DELETE unknown url 404" "404" "$code"

code=$(curl -s -o /tmp/u1.json -w "%{http_code}" $BASE/api/account/store-photos)
chk "GET without token 401" "401" "$code"

echo "── 7. inject a fake URL straight into sqlite → GET/DELETE roundtrip ──"
FAKE='https://res.cloudinary.com/testcloud/image/upload/v1700000000/dmk-mart/customers/test123.jpg'
node -e "
const {PrismaClient}=require('@prisma/client');
const p=new PrismaClient();
p.customer.update({where:{phone:'$PHONE_JSON'},data:{storePhotos:JSON.stringify(['$FAKE'])}}).then(()=>{console.log('injected');process.exit(0)}).catch(e=>{console.log('ERR',e.message);process.exit(1)})
"
curl -s $BASE/api/account/store-photos -H "x-customer-token: $CTOKEN" > /tmp/g2.json
has "GET shows injected photo" 'test123.jpg' /tmp/g2.json
curl -s -X DELETE $BASE/api/account/store-photos -H "x-customer-token: $CTOKEN" -H 'content-type: application/json' -d "{\"url\":\"$FAKE\"}" > /tmp/d2.json
has "DELETE removes it" '"photos":\[\]' /tmp/d2.json

echo "── 8. /api/auth/me exposes storePhotos ──"
curl -s $BASE/api/auth/me -H "x-customer-token: $CTOKEN" > /tmp/me.json
has "me has storePhotos key" '"storePhotos":' /tmp/me.json

echo "── 9. admin routes ──"
curl -s -X POST $BASE/api/admin/login -H 'content-type: application/json' -d '{"loginId":"B2B DMK Mart","password":"1234"}' > /tmp/al.json
ATOKEN=$(python3 -c "import json;print(json.load(open('/tmp/al.json')).get('token',''))")
[ -n "$ATOKEN" ] && { PASS=$((PASS+1)); echo "PASS  admin login token"; } || { FAIL=$((FAIL+1)); echo "FAIL  admin login"; }

CID=$(node -e "const{PrismaClient}=require('@prisma/client');const p=new PrismaClient();p.customer.findUnique({where:{phone:'$PHONE_JSON'}}).then(c=>{console.log(c.id);process.exit(0)})")
code=$(curl -s -o /tmp/ag.json -w "%{http_code}" $BASE/api/admin/customers/$CID/store-photos -H "authorization: Bearer $ATOKEN")
chk "admin GET 200" "200" "$code"; has "admin GET photos" '"photos":' /tmp/ag.json
code=$(curl -s -o /tmp/ap.json -w "%{http_code}" -X POST $BASE/api/admin/customers/$CID/store-photos -H "authorization: Bearer $ATOKEN" -F "photos=@/tmp/p1.png")
chk "admin POST without creds 502" "502" "$code"
code=$(curl -s -o /tmp/ad.json -w "%{http_code}" -X DELETE $BASE/api/admin/customers/$CID/store-photos -H "authorization: Bearer $ATOKEN" -H 'content-type: application/json' -d '{"url":"nope"}')
chk "admin DELETE unknown 404" "404" "$code"
code=$(curl -s -o /tmp/an.json -w "%{http_code}" $BASE/api/admin/customers/$CID/store-photos)
chk "admin GET without token 401" "401" "$code"
code=$(curl -s -o /tmp/ax.json -w "%{http_code}" $BASE/api/admin/customers/missingid/store-photos -H "authorization: Bearer $ATOKEN")
chk "admin GET bad id 404" "404" "$code"

echo "── 10. signup-page UI renders (account + login) ──"
acc_code=$(curl -s -o /tmp/account.html -w "%{http_code}" $BASE/account)
if [ "$acc_code" = "200" ] || [ "$acc_code" = "307" ]; then PASS=$((PASS+1)); echo "PASS  account page responds ($acc_code)"; else FAIL=$((FAIL+1)); echo "FAIL  account page code=$acc_code"; fi
code=$(curl -s -o /dev/null -w "%{http_code}" $BASE/login)
chk "login page 200" "200" "$code"

echo ""
echo "══════════ RESULT: $PASS passed, $FAIL failed ══════════"
kill $DEVPID 2>/dev/null
pkill -f "next dev" 2>/dev/null
exit 0
