/** E2E test for the profile gate: create APPROVED test customer → login → me → patch → me */
import { createHash, randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();
const PHONE = "9812300000";
const PASSWORD = "test1234";

async function main() {
  const hash = createHash("sha256").update(PASSWORD).digest("hex");
  await db.customer.deleteMany({ where: { phone: PHONE } });
  const c = await db.customer.create({
    data: {
      phone: PHONE,
      name: "",
      shopName: "",
      status: "APPROVED",
      password: hash,
      customerType: "RETAILER",
      tier: "tier2",
    },
  });
  console.log("CREATED", c.id);

  // 1. login
  const login = await fetch("http://localhost:3000/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ identifier: PHONE, password: PASSWORD }),
  });
  const loginData = await login.json();
  if (!login.ok) throw new Error("LOGIN FAILED: " + JSON.stringify(loginData));
  const token = loginData.token;
  console.log("LOGIN OK", Boolean(token));

  // 2. /me → expect profileComplete=false
  const me1 = await (await fetch("http://localhost:3000/api/auth/me", { headers: { "x-customer-token": token } })).json();
  console.log("ME1 profileComplete:", me1.customer.profileComplete);
  console.log("ME1 missing:", JSON.stringify(me1.customer.missingProfile));

  // 3. PATCH profile fields + lat/lng
  const patch = await fetch("http://localhost:3000/api/auth/me", {
    method: "PATCH",
    headers: { "content-type": "application/json", "x-customer-token": token },
    body: JSON.stringify({
      name: "Ramesh Patel", shopName: "Patel Hardware", email: "ramesh@test.in",
      gstin: "27ABCDE1234F1Z5", address: "Shop 12, Main Bazaar Road", city: "Pune",
      pincode: "411001", lat: 18.5204, lng: 73.8567, geoSource: "GPS",
    }),
  });
  const patchData = await patch.json();
  console.log("PATCH:", patch.status, patchData.ok === true ? "ok" : JSON.stringify(patchData));

  // 4. set storePhotos directly in DB (Cloudinary upload not testable offline)
  await db.customer.update({
    where: { id: c.id },
    data: { storePhotos: JSON.stringify(["https://res.cloudinary.com/demo/image/upload/sample.jpg"]) },
  });

  // 5. /me again → expect profileComplete=true
  const me2 = await (await fetch("http://localhost:3000/api/auth/me", { headers: { "x-customer-token": token } })).json();
  console.log("ME2 profileComplete:", me2.customer.profileComplete, "| missing:", JSON.stringify(me2.customer.missingProfile));
  console.log("ME2 lat/lng:", me2.customer.lat, me2.customer.lng);

  // cleanup
  await db.customer.delete({ where: { id: c.id } });
  console.log("CLEANED UP");
  await db.$disconnect();
}

main().catch((e) => { console.error("TEST FAILED:", e.message); process.exit(1); });
