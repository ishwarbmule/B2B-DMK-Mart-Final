/**
 * Detect which signing secrets PRODUCTION actually uses — the code falls back
 * to built-in defaults when the env var is unset, so we can tell by logging in
 * and verifying the returned token locally against the fallback secret.
 * Read-only: one admin login + one customer login. No secrets are printed.
 */
import { createHmac } from "crypto";

const BASE = "https://b2b-dmk-mart.vercel.app";
const ADMIN_FALLBACK = "dmk-mart-admin-hmac-secret-2026";
const CUSTOMER_FALLBACK = "dmk-mart-customer-hmac-secret-2026";

const rows = (await import("/home/z/my-project/scripts/customer-master-rows.json", { with: { type: "json" } })).default;
const pw = (phone) => rows.find((r) => r["Mobile Phone"] === phone)["Store Plain Password"];

const jf = async (path, body, headers = {}) => {
  const res = await fetch(BASE + path, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, d: await res.json().catch(() => ({})) };
};

// admin token: `${ts}.${sig24}` with sig = HMAC(secret, ts).slice(0,24)
const a = await jf("/api/admin/login", { loginId: "B2B DMK Mart", password: "1234" });
const adminTok = a.d.token || "";
const tsA = adminTok.split(".")[0];
const expectA = createHmac("sha256", ADMIN_FALLBACK).update(tsA).digest("hex").slice(0, 24);
console.log("ADMIN_AUTH_SECRET on prod =", adminTok.split(".")[1] === expectA ? "BUILT-IN FALLBACK (env unset)" : "custom env value (copy from Vercel)");

// customer token: `${id}.${ts}.${sig32}` with sig = HMAC(secret, `${id}.${ts}`).slice(0,32)
const c = await jf("/api/auth/login", { identifier: "8669141645", password: pw("8669141645") });
const custTok = c.d.token || "";
const [cid, tsC, sigC] = custTok.split(".");
const expectC = createHmac("sha256", CUSTOMER_FALLBACK).update(`${cid}.${tsC}`).digest("hex").slice(0, 32);
console.log("CUSTOMER_AUTH_SECRET on prod =", sigC === expectC ? "BUILT-IN FALLBACK (env unset)" : "custom env value (copy from Vercel)");
