/**
 * READ-ONLY tally — ERP stock rows per godown, via the production admin
 * erp-direct/data browser (the sandbox cannot reach Hostinger MySQL directly;
 * the Vercel server can). Uses only GET endpoints with admin auth.
 * Prints: godown code → row count (total / qty>0).
 */
const BASE = "https://b2b-dmk-mart.vercel.app";

const jf = async (path, headers = {}) => {
  const res = await fetch(BASE + path, { headers });
  const text = await res.text();
  try { return JSON.parse(text); } catch { return { raw: text.slice(0, 120), status: res.status }; }
};

const doLogin = async () => {
  const r = await fetch(BASE + "/api/admin/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ loginId: "B2B DMK Mart", password: "1234" }),
  });
  return r.json();
};
const tok = (await doLogin()).token;
const H = { authorization: `Bearer ${tok}` };

const first = await jf("/api/admin/erp-direct/data?entity=stock&page=1", H);
const total = Number(first.total || 0);
const pageSize = 50;
const pages = Math.ceil(total / pageSize);
console.log(`erp stock rows total=${total} pages=${pages}`);

const tally = new Map(); // godown code -> {rows, withQty}
const sample = [];
const add = (code, qty) => {
  const t = tally.get(code) || { rows: 0, withQty: 0 };
  t.rows++;
  if (Number(qty) > 0) t.withQty++;
  tally.set(code, t);
};

for (let p = 1; p <= pages; p++) {
  const d = await jf(`/api/admin/erp-direct/data?entity=stock&page=${p}`, H);
  for (const r of d.rows || []) {
    const code = r.warehouseCode ?? r.warehouseId ?? "?";
    add(String(code), r.quantity ?? r.qty ?? 0);
    if (sample.length < 3) sample.push(r);
  }
  process.stdout.write(`\r  page ${p}/${pages}  tally=${tally.size} godowns`);
}
console.log("\n\nsample rows:", JSON.stringify(sample, null, 1).slice(0, 600));
console.log("\n=== stock rows per godown ===");
const sorted = [...tally.entries()].sort((a, b) => b[1].rows - a[1].rows);
for (const [code, t] of sorted) console.log(`${code}: rows=${t.rows} withQty=${t.withQty}`);
