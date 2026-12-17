/** One-off: ensure the profile-gate test customer exists and print a login token. */
import { createHash } from "node:crypto";
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();
const PHONE = "9812300000";
const PASSWORD = "test1234";

const hash = createHash("sha256").update(PASSWORD).digest("hex");
await db.customer.upsert({
  where: { phone: PHONE },
  update: { password: hash, status: "APPROVED" },
  create: {
    phone: PHONE,
    name: "Test Account",
    shopName: "Test Store",
    status: "APPROVED",
    password: hash,
    customerType: "RETAILER",
    tier: "tier2",
  },
});
const login = await fetch("http://localhost:3000/api/auth/login", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ identifier: PHONE, password: PASSWORD }),
});
const data = await login.json();
console.log("LOGIN", login.status, "token:", data.token ? "yes" : "no");
if (data.token) console.log("TOKEN=" + data.token);
await db.$disconnect();
