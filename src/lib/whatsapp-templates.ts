/** Anti-ban message variation engine — src/lib/whatsapp-templates.ts
 *
 *  WHY: identical automated texts are the #1 fingerprint WhatsApp's spam systems
 *  look for. Every generator below composes a message from independently randomized
 *  greetings + body phrasings + closings (with a no-immediate-repeat guard), so two
 *  consecutive customers — or the same customer twice — never receive the same text,
 *  while the *key details* (name, order id, amount, status, OTP) always stay bold and exact.
 *
 *  WhatsApp bold = *text*. Tone: natural Indian B2B, polite and concise — no emoji spam,
 *  no robotic repeated wording. Used by src/lib/whatsapp.ts (Baileys QR channel).
 */

/* ── variation picker: random, never the same variant twice in a row ───────── */

const lastPick: Record<string, number> = {};

function pick<T>(key: string, variants: T[]): T {
  if (variants.length <= 1) return variants[0];
  let i = Math.floor(Math.random() * variants.length);
  if (i === lastPick[key]) i = (i + 1) % variants.length; // guaranteed change
  lastPick[key] = i;
  return variants[i];
}

function rupees(amount: number | string): string {
  return `₹${Number(amount || 0).toLocaleString("en-IN")}`;
}

const GREETINGS = [
  (name: string) => `Namaste *${name}* ji,`,
  (name: string) => `Hello *${name}* ji,`,
  (name: string) => `Hi *${name}*,`,
  (name: string) => `Dear *${name}*,`,
  (name: string) => `Namaste! Greetings *${name}* ji,`,
  (name: string) => `Hello *${name}* ji, hope business is going well,`,
  (name: string) => `Warm greetings *${name}* ji,`,
];

const CLOSINGS = [
  "Thank you for choosing DMK Mart B2B.",
  "Thanks for ordering with DMK Mart — we appreciate your business.",
  "Team DMK Mart B2B — wholesale rates, dependable delivery.",
  "We will keep you updated at every step. — DMK Mart B2B",
  "Any question? Just reply to this message. — DMK Mart B2B",
  "DMK Mart B2B — thank you for your continued trust.",
  "For anything you need, simply reply here. — DMK Mart B2B",
];

/* ── 1. Order placed ─────────────────────────────────────────────────────────── */

export function getOrderPlacedMessage(input: {
  customerName: string;
  orderId: string;
  totalAmount: number;
  itemCount: number;
}): string {
  const name = (input.customerName || "customer").trim();
  const total = rupees(input.totalAmount);
  const items = Math.max(1, Math.round(Number(input.itemCount) || 1));
  const pieces = items === 1 ? "1 item" : `${items} items`;

  const bodies = [
    `Your order *${input.orderId}* for ${pieces} (${total}) has been received. We are confirming stock and will update you shortly.`,
    `We have received order *${input.orderId}* — ${pieces}, total ${total}. Our team is checking availability and will confirm soon.`,
    `Order *${input.orderId}* is in — ${pieces} at ${total}. Confirmation is on the way, stock permitting.`,
    `Thanks for your order *${input.orderId}* (${pieces} · ${total}). It is now awaiting confirmation at our warehouse.`,
    `Order received: *${input.orderId}* — ${pieces}, amount ${total}. Our team will verify and confirm it shortly.`,
    `Your new order *${input.orderId}* (${pieces} · ${total}) has reached us. Please wait for our confirmation message before dispatch planning.`,
    `Got it — order *${input.orderId}* for ${pieces}, payable ${total}. We are verifying the details and will confirm shortly.`,
  ];

  return `${pick("greet", GREETINGS)(name)}\n\n${pick("placed", bodies)}\n\n${pick("close", CLOSINGS)}`;
}

/* ── 2. Order status update ──────────────────────────────────────────────────── */

export function getOrderStatusMessage(input: {
  customerName: string;
  orderId: string;
  status: string;
  trackingNote?: string;
}): string {
  const name = (input.customerName || "customer").trim();
  const status = String(input.status || "").toUpperCase();
  const note = (input.trackingNote || "").trim();

  const bodies: Record<string, string[]> = {
    PENDING: [
      `Order *${input.orderId}* is received and awaiting confirmation.`,
      `Your order *${input.orderId}* is in our queue — confirmation will follow shortly.`,
      `We have your order *${input.orderId}* and it is pending confirmation at the warehouse.`,
    ],
    CONFIRMED: [
      `Good news — order *${input.orderId}* is confirmed and moving to packing.`,
      `Order *${input.orderId}* is confirmed. Our warehouse team has started preparing it.`,
      `Confirmed! Order *${input.orderId}* is now being prepared at our warehouse.`,
    ],
    PACKED: [
      `Order *${input.orderId}* is packed and ready for dispatch.`,
      `Your order *${input.orderId}* has been carefully packed and is waiting for the delivery van.`,
      `Packing complete for order *${input.orderId}* — dispatch is next.`,
    ],
    DISPATCHED: [
      `Order *${input.orderId}* is on the way to you.`,
      `Your order *${input.orderId}* has left our warehouse and is out for delivery.`,
      `Dispatch done — order *${input.orderId}* is travelling to your store.`,
    ],
    DELIVERED: [
      `Order *${input.orderId}* has been delivered. Hope everything reached you in perfect condition.`,
      `Delivery complete for order *${input.orderId}* — thank you for the business.`,
      `Your order *${input.orderId}* has reached you. We look forward to serving you again.`,
    ],
    CANCELLED: [
      `Order *${input.orderId}* has been cancelled as requested. Any payment made will be refunded within 3–5 working days.`,
      `Your order *${input.orderId}* stands cancelled. Refunds, if any, reach your account in 3–5 working days.`,
      `As per your request, order *${input.orderId}* is cancelled. We will process any refund in 3–5 working days.`,
    ],
  };

  const generic = [
    `Status update for order *${input.orderId}*: ${status}.`,
    `Order *${input.orderId}* — current status: ${status}.`,
  ];
  const body = pick(`status-${status}`, bodies[status] ?? generic);

  const tracking = note ? `\n\n${note}` : "";
  return `${pick("greet", GREETINGS)(name)}\n\n${body}${tracking}\n\n${pick("close", CLOSINGS)}`;
}

/* ── 3. Forgot password OTP ──────────────────────────────────────────────────── */

export function getForgotPasswordOtpMessage(input: {
  customerName: string;
  otp: string;
  expiryMinutes: number;
}): string {
  const name = (input.customerName || "customer").trim();
  const mins = Math.max(1, Math.round(input.expiryMinutes || 10));

  const bodies = [
    `Your DMK Mart password reset code is *${input.otp}*. It is valid for ${mins} minutes — please do not share it with anyone, not even our staff.`,
    `Here is your password reset code: *${input.otp}* (valid ${mins} minutes). For your account's safety, never share this code.`,
    `To reset your DMK Mart password, use code *${input.otp}*. It expires in ${mins} minutes. Please keep it private.`,
    `Password reset requested. Code: *${input.otp}* — expires in ${mins} minutes. Do not share it with anyone.`,
    `Use *${input.otp}* to set a new DMK Mart password. The code is valid for ${mins} minutes and only for you.`,
    `Reset code for your DMK Mart account: *${input.otp}*. Valid ${mins} minutes — sharing it could risk your account.`,
    `You asked to reset your password. Enter *${input.otp}* on the reset screen within ${mins} minutes. Please don't share this code.`,
  ];

  const closings = [
    "If this wasn't you, please contact DMK Mart support immediately.",
    "Didn't request this? Someone may be trying to access your account — let us know right away.",
    "No reset requested? Please ignore this message and inform our team.",
    "Your account stays safe as long as this code stays with you. — DMK Mart B2B",
  ];

  return `${pick("greet", GREETINGS)(name)}\n\n${pick("forgot", bodies)}\n\n${pick("forgotClose", closings)}`;
}

/* ── 4. Passwordless login OTP (ERP customers) ───────────────────────────────── */

export function getLoginOtpMessage(input: {
  customerName: string;
  otp: string;
  expiryMinutes: number;
}): string {
  const name = (input.customerName || "customer").trim();
  const mins = Math.max(1, Math.round(input.expiryMinutes || 10));

  const bodies = [
    `Your DMK Mart login code is *${input.otp}*. Valid for ${mins} minutes — please do not share it with anyone.`,
    `Welcome back to DMK Mart B2B! Enter *${input.otp}* to sign in. The code expires in ${mins} minutes.`,
    `Login code: *${input.otp}* (valid ${mins} minutes). Keep it to yourself — DMK Mart staff will never ask for it.`,
    `To sign in to your DMK Mart B2B account, use code *${input.otp}* within ${mins} minutes.`,
    `Your one-time login code is *${input.otp}* — it works for the next ${mins} minutes only.`,
    `Sign-in code for DMK Mart: *${input.otp}*. Expires in ${mins} minutes. Never share this with anyone.`,
    `Ready to log in? Your DMK Mart code is *${input.otp}* — valid ${mins} minutes, for your eyes only.`,
  ];

  const closings = [
    "If you didn't try to log in, please notify DMK Mart support.",
    "Not you? Please inform us immediately so we can secure your account.",
    "Didn't request a login code? Just ignore this message or tell our team.",
    "Happy shopping with DMK Mart B2B!",
  ];

  return `${pick("greet", GREETINGS)(name)}\n\n${pick("login", bodies)}\n\n${pick("loginClose", closings)}`;
}
