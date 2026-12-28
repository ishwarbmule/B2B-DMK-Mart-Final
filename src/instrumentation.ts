/**
 * instrumentation.ts — process-level crash shield for the Hostinger standalone server.
 *
 * WHY THIS EXISTS: the WhatsApp QR engine (Baileys) runs long-lived websockets inside
 * the same Node process as the storefront. Baileys' internals occasionally surface
 * stray promise rejections (a query racing a dropped socket, a protobuf edge case on
 * an unregistered number). Node's default for an unhandled rejection is to EXIT the
 * process — pm2 then restarts it, and every in-flight request on the Hostinger proxy
 * turns into a "502 Bad Gateway" storm (exactly the /api/admin/whatsapp/send 502
 * symptom in the admin WhatsApp device section, alongside random 504s on other APIs
 * while the process was down/restarting).
 *
 * register() runs once at server boot (Next.js instrumentation hook). We keep the
 * process ALIVE on stray rejections/exceptions: log loudly into server.log instead of
 * dying. Route handlers still catch their own errors — this is only the last line of
 * defence so one failed WhatsApp send can never take the whole site down again.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  let rejectionCount = 0;
  let exceptionCount = 0;

  process.on("unhandledRejection", (reason: unknown) => {
    rejectionCount++;
    const msg =
      reason instanceof Error
        ? `${reason.message}${reason.stack ? `\n${reason.stack.split("\n").slice(1, 4).join("\n")}` : ""}`
        : String(reason);
    console.error(`[PROCESS-GUARD] unhandled rejection #${rejectionCount} (process kept alive): ${msg}`);
  });

  process.on("uncaughtException", (err: unknown) => {
    exceptionCount++;
    const msg =
      err instanceof Error
        ? `${err.message}${err.stack ? `\n${err.stack.split("\n").slice(1, 4).join("\n")}` : ""}`
        : String(err);
    console.error(`[PROCESS-GUARD] uncaught exception #${exceptionCount} (process kept alive): ${msg}`);
  });

  console.log("[PROCESS-GUARD] crash shield armed — stray Baileys rejections can no longer kill the server (502 storms)");
}
