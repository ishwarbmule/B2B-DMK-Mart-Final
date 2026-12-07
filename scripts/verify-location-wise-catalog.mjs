/**
 * VERIFY — location-wise two-warehouse buying, end to end on production.
 *  A) /api/auth/me ranks the buyer's HOME warehouse by city (SUPA → Kolhar belt)
 *  B) /api/products auto-scopes to the nearby godown (buyerWarehouse field)
 *  C) per-warehouse catalogs really differ (Kolhar-only + Pune-only SKUs)
 *  D) control buyer (Pune belt) still auto-scopes to Pune
 */
const BASE = "https://b2b-dmk-mart.vercel.app";
let fails = 0;
const check = (name, ok, detail = "") => {
  console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : `  [${detail}]`));
  if (!ok) fails++;
};
const jf = async (path, opts = {}, headers = {}) => {
  const res = await fetch(BASE + path, {
    method: opts.method || "GET",
    headers: { "content-type": "application/json", ...headers },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    signal: AbortSignal.timeout(120_000),
  });
  const text = await res.text();
  let d; try { d = JSON.parse(text); } catch { d = { raw: text.slice(0, 150) }; }
  return { status: res.status, d };
};
const rows = (await import("/home/z/my-project/scripts/customer-master-rows.json", { with: { type: "json" } })).default;
const pw = (phone) => rows.find((r) => r["Mobile Phone"] === phone)["Store Plain Password"];
const login = async (phone) => {
  const { status, d } = await jf("/api/auth/login", { method: "POST", body: { identifier: phone, password: pw(phone) } });
  if (status !== 200 || !d.token) throw new Error(`login ${phone}: ${status}`);
  return d.token;
};

// admin login for city lookup
const lg = await jf("/api/admin/login", { method: "POST", body: { loginId: "B2B DMK Mart", password: "1234" } });
const AH = { authorization: `Bearer ${lg.d.token}` };
const cs = await jf("/api/admin/crud/customers", {}, AH);
const customers = cs.d.rows || [];
const phoneOf = async (cityHint) => {
  const c = customers.find((r) => (r.city || "").toUpperCase().includes(cityHint.toUpperCase()));
  return c ? { phone: c.phone, city: c.city } : null;
};

const tokA = await login("8669141645"); // Karan — city SUPA (Kolhar belt)
const CH = { "x-customer-token": tokA };

// A) home-warehouse ranking
const me = await jf("/api/auth/me", {}, CH);
const ranked = me.d.warehouses || [];
const home = ranked[0];
console.log(`     Karan city=${me.d.customer?.city} · ranked: ${ranked.map((w) => w.name).join(" > ")}`);
check("A SUPA buyer's home warehouse = KOLHAR WARE HOUSE", home && /kolhar/i.test(home.name), JSON.stringify(ranked.map((w) => w.name)));

// B) products auto-scope (no cookie/header — pure location rule)
const auto = await jf("/api/products?page=1&limit=60&sort=name-asc", {}, CH);
const autoNames = (auto.d.products || []);
check("B1 auto-scope serving warehouse = Kolhar", auto.d.buyerWarehouse && /kolhar/i.test(auto.d.buyerWarehouse), `buyerWarehouse=${auto.d.buyerWarehouse}`);
check("B2 auto-scoped list non-empty", autoNames.length > 10, `rows=${autoNames.length}`);

// C) per-warehouse catalogs differ
const kol = await jf("/api/products?page=1&limit=200&sort=name-asc", {}, { ...CH, "x-warehouse-id": ranked.find((w) => /kolhar/i.test(w.name))?.id || "" });
const pun = await jf("/api/products?page=1&limit=200&sort=name-asc", {}, { ...CH, "x-warehouse-id": ranked.find((w) => /pune/i.test(w.name))?.id || "" });
const kolIds = new Set((kol.d.products || []).map((p) => p.id));
const punIds = new Set((pun.d.products || []).map((p) => p.id));
const onlyKol = [...kolIds].filter((id) => !punIds.has(id));
const onlyPun = [...punIds].filter((id) => !kolIds.has(id));
console.log(`     Kolhar-scope=${kolIds.size} · Pune-scope=${punIds.size} · Kolhar-only=${onlyKol.length} · Pune-only=${onlyPun.length}`);
check("C1 Kolhar stocks SKUs Pune does not", kolIds.size > 10 && onlyKol.length > 0, `onlyKol=${onlyKol.length}`);
check("C2 Pune stocks SKUs Kolhar does not", punIds.size > 10 && onlyPun.length > 0, `onlyPun=${onlyPun.length}`);
check("C3 buyerWarehouse follows the explicit choice", /kolhar/i.test(kol.d.buyerWarehouse || "") && /pune/i.test(pun.d.buyerWarehouse || ""), `kol=${kol.d.buyerWarehouse} pun=${pun.d.buyerWarehouse}`);

// D) control buyer auto-scope by THEIR city
const ctrl = (customers.find((r) => r.phone === "9370832476") || null);
if (ctrl) {
  console.log(`     control buyer city=${ctrl.city}`);
  const tokB = await login("9370832476");
  const meB = await jf("/api/auth/me", {}, { "x-customer-token": tokB });
  const homeB = (meB.d.warehouses || [])[0];
  const isPuneCity = /pune|wagholi|hadapsar|pcmc|pimpri/i.test(ctrl.city || "");
  if (isPuneCity) {
    check("D Pune-belt buyer auto-scopes to Pune", homeB && /pune/i.test(homeB.name), JSON.stringify((meB.d.warehouses || []).map((w) => w.name)));
  } else {
    console.log(`     (control buyer city "${ctrl.city}" is not Pune-belt — home=${homeB?.name}; informational only)`);
  }
} else {
  console.log("     (control buyer 9370832476 not found — skipping D)");
}

console.log("\n" + (fails ? `FAILURES: ${fails}` : "ALL PASS"));
process.exit(fails ? 1 : 0);
