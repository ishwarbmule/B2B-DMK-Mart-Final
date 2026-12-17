/** One-off: seed a minimal test warehouse for local reproduction. */
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();
const existing = await db.warehouse.findFirst({ where: { code: "TEST01" } });
const w =
  existing ??
  (await db.warehouse.create({
    data: { name: "Test Godown", code: "TEST01", address: "Test Road 1", city: "Mumbai", phone: "9812300000", lat: 19.07, lng: 72.87 },
  }));
console.log("warehouse ready:", w.id, w.name);
await db.$disconnect();
