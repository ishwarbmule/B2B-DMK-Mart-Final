/**
 * Town normalization — the matching core of the trip-dispatch WhatsApp system.
 *
 * Customer towns arrive messy ("  wagholi ", "Pune City,Shrukwar Peth", "Loni",
 * "Rajgurunagar (Khed)"). ERP trip payloads carry clean belt-town lists. This
 * module normalizes BOTH sides into comparable keys and resolves them against
 * the warehouse-belt masters in maharashtra.ts.
 *
 * Design rules (from the trip-dispatch spec):
 *  • trim + lowercase + collapse spaces, strip punctuation the matching cares
 *    about, PRESERVE the original display text;
 *  • parenthetical entries: "Rajgurunagar (Khed)" matches both the full name
 *    and the alias "Khed" — but ONLY inside its own belt ("Kedgaon (Daund)"
 *    never meets "Kedgaon (Ahmednagar)" because belts differ);
 *  • same-name towns in different belts stay distinct ("Akola (Ahmednagar)"
 *    ≠ Akola Vidarbha, "Karjat (Ahmednagar)" ≠ Karjat Raigad, "Loni
 *    (Ahmednagar)" ≠ Loni Kalbhor);
 *  • "Wagholi" and "Wagholi Dhanora" stay distinct unless an alias maps them;
 *  • token-wise fallback for real profile garbage ("Pune, Wagholi" → the shop's
 *    own area decides the belt).
 */

import { KOLHAR_NEARBY, PUNE_NEARBY, REST_OF_MAHARASHTRA } from "./maharashtra";

/** A normalized town key: deterministic, lowercase, no parens/extra spaces. */
export function normalizeTown(raw: string): string {
  return String(raw || "")
    .toLowerCase()
    .replace(/[`'"’‘.,]/g, " ") // quotes/dots/commas → space (never part of a key)
    .replace(/\s*\(.*?\)\s*/g, " ") // strip parenthetical suffixes → they become aliases
    .replace(/[^a-z0-9]+/g, " ") // remaining specials → space
    .replace(/\s+/g, " ")
    .trim();
}

/** Everything inside (…) of the raw name — "Rajgurunagar (Khed)" → "khed". */
function parenParts(raw: string): string[] {
  return (String(raw || "").match(/\(([^)]+)\)/g) || [])
    .map((p) => normalizeTown(p.replace(/[()]/g, "")))
    .filter(Boolean);
}

export type TownMatch = {
  townRaw: string; // display name from the belt master
  beltCode: "PUNE" | "KOLHAR" | "REST_MH";
  method: "EXACT" | "PAREN" | "ALIAS" | "TOKEN" | "NONE";
  confidence: number; // 1 = direct master hit, 0.9 paren/alias, 0.75 token
};

type BeltEntry = { raw: string; norm: string; parens: string[]; full: string };

function beltEntries(list: string[], beltCode: TownMatch["beltCode"]): BeltEntry[] {
  return list.map((raw) => {
    const norm = normalizeTown(raw);
    const parens = parenParts(raw);
    // full key = core + paren content — "Kedgaon (Daund)" → "kedgaon daund",
    // distinct from "Kedgaon (Ahmednagar)" → "kedgaon ahmednagar" (spec rule:
    // same-core towns stay distinct by belt/context)
    return { raw, norm, parens, full: [norm, ...parens].join(" ").trim() };
  });
}

const PUNE_ENTRIES = beltEntries(PUNE_NEARBY, "PUNE");
const KOLHAR_ENTRIES = beltEntries(KOLHAR_NEARBY, "KOLHAR");
const REST_ENTRIES = beltEntries(REST_OF_MAHARASHTRA, "REST_MH");

/** Explicit aliases — spelling variants ERP/customers actually write.
 *  Keys are normalized; targets are the master's raw town name. Only the two
 *  big belts need them (REST_MH is wide enough that collisions are unlikely). */
const TOWN_ALIASES: Record<string, { town: string; belt: TownMatch["beltCode"] }> = {
  // Pune belt
  pimpri: { town: "Pimpri-Chinchwad", belt: "PUNE" },
  chinchwadgaon: { town: "Pimpri-Chinchwad", belt: "PUNE" },
  pcmc: { town: "Pimpri-Chinchwad", belt: "PUNE" },
  hinjewadi: { town: "Hinjawadi", belt: "PUNE" },
  punecity: { town: "Pune", belt: "PUNE" },
  lonikand: { town: "Wagholi", belt: "PUNE" },
  wagholidhanora: { town: "Wagholi Dhanora", belt: "PUNE" }, // kept distinct from Wagholi
  ranjangaonmidc: { town: "Ranjangaon", belt: "PUNE" },
  khedcity: { town: "Rajgurunagar (Khed)", belt: "PUNE" },
  rajgurunagar: { town: "Rajgurunagar (Khed)", belt: "PUNE" },
  sanaswadimidc: { town: "Sanaswadi", belt: "PUNE" },
  kurkumbhmidc: { town: "Kurkumbh", belt: "PUNE" },
  // Kolhar belt
  ahmednagarcity: { town: "Ahmednagar", belt: "KOLHAR" },
  nagar: { town: "Ahmednagar", belt: "KOLHAR" },
  ahmednagarmidc: { town: "Ahmednagar MIDC", belt: "KOLHAR" },
  shrirampoor: { town: "Shrirampur", belt: "KOLHAR" },
  shirdi: { town: "Shirdi", belt: "KOLHAR" },
  rahata: { town: "Rahata", belt: "KOLHAR" },
  kopargaonmidc: { town: "Kopargaon", belt: "KOLHAR" },
  loni: { town: "Loni (Ahmednagar)", belt: "KOLHAR" },
  kedgaon: { town: "Kedgaon (Ahmednagar)", belt: "KOLHAR" }, // bare "Kedgaon" → the belt we serve from Kolhar
  karjat: { town: "Karjat (Ahmednagar)", belt: "KOLHAR" }, // bare "Karjat" → Ahmednagar belt (Raigad Karjat not served)
  akolabelt: { town: "Akola (Ahmednagar)", belt: "KOLHAR" }, // "akola" alone stays Vidarbha (REST_MH)
};

/** One lookup pass. Parenthesized masters only accept FULL-KEY hits (input
 *  carries the same paren text) so bare names never silently collapse into a
 *  same-core town of another belt; bare names resolve through the alias table
 *  or the PAREN/alias passes below. */
function lookupFull(input: { norm: string; parens: string[]; full: string }): TownMatch | null {
  const pass = (entries: BeltEntry[], beltCode: TownMatch["beltCode"]): TownMatch | null => {
    for (const e of entries) {
      if (e.parens.length) {
        if (e.full === input.full) return { townRaw: e.raw, beltCode, method: "EXACT", confidence: 1 };
      } else if (e.norm === input.norm) {
        return { townRaw: e.raw, beltCode, method: "EXACT", confidence: 1 };
      }
    }
    return null;
  };
  return (
    pass(PUNE_ENTRIES, "PUNE") ||
    pass(KOLHAR_ENTRIES, "KOLHAR") ||
    pass(REST_ENTRIES, "REST_MH")
  );
}

/** Bare input vs a master's paren alias — "Khed" matches "Rajgurunagar (Khed)".
 *  Runs AFTER un-parenthesized EXACT so standalone towns win first. */
function lookupParen(norm: string): TownMatch | null {
  const pass = (entries: BeltEntry[], beltCode: TownMatch["beltCode"]): TownMatch | null => {
    for (const e of entries) {
      if (e.parens.length && e.parens.some((p) => p === norm))
        return { townRaw: e.raw, beltCode, method: "PAREN", confidence: 0.9 };
    }
    return null;
  };
  return (
    pass(PUNE_ENTRIES, "PUNE") ||
    pass(KOLHAR_ENTRIES, "KOLHAR") ||
    pass(REST_ENTRIES, "REST_MH")
  );
}

function aliasHit(key: string): TownMatch | null {
  const a = TOWN_ALIASES[key] || TOWN_ALIASES[key.replace(/\s+/g, "")];
  if (!a) return null;
  const m = lookupFull({ norm: normalizeTown(a.town), parens: parenParts(a.town), full: fullKeyOf(a.town) });
  return m ? { ...m, method: "ALIAS", confidence: 0.85 } : null;
}

function fullKeyOf(raw: string): string {
  return [normalizeTown(raw), ...parenParts(raw)].join(" ").trim();
}

/**
 * Resolve a raw customer/trip town to a belt-town master entry.
 * Order: full-string master hit → alias table → paren/alias pieces of the raw
 * value → comma/space tokens (>3 chars). "NONE" never happens here — null does.
 */
export function matchTown(raw: string): TownMatch | null {
  const rawStr = String(raw || "").trim();
  if (!rawStr) return null;

  const inNorm = normalizeTown(rawStr);
  const inParens = parenParts(rawStr);
  const inFull = [inNorm, ...inParens].join(" ").trim();

  const direct = lookupFull({ norm: inNorm, parens: inParens, full: inFull });
  if (direct) return direct;

  const alias = aliasHit(inFull) || aliasHit(inNorm);
  if (alias) return alias;

  // bare input vs parenthesized masters ("Khed" → "Rajgurunagar (Khed)")
  if (!inParens.length) {
    const paren = lookupParen(inNorm);
    if (paren) return paren;
  } else {
    // paren pieces of the raw value ("Loni (Ahmednagar)" → "loni")
    for (const p of inParens) {
      const hit = lookupParen(p) || aliasHit(p);
      if (hit) return hit;
    }
  }

  // token sweep — real profiles carry "Pune, Wagholi" / "Pune City Shukrawar Peth".
  // The FIRST matching token wins (city-first bias): area sub-localities are the
  // noisiest part of a profile ("Shrukwar Peth" fragments hit unrelated master
  // towns like Nashik's Peth), while the leading city/belt decides the godown.
  // Trip-town MEMBERSHIP uses matchTownList() below, which checks every token
  // against the trip's towns — nothing is lost to the city-first bias.
  const tokens = rawStr
    .split(/[,;/·•|]+|\s+/)
    .map((t) => normalizeTown(t))
    .filter((t) => t.length > 2);
  for (const t of tokens) {
    const hit =
      lookupFull({ norm: t, parens: [], full: t }) ||
      lookupParen(t) ||
      aliasHit(t);
    if (hit) return { ...hit, method: hit.method === "ALIAS" ? "ALIAS" : "TOKEN", confidence: hit.method === "ALIAS" ? 0.85 : 0.75 };
  }
  return null;
}

/** Does a customer's (messy) town string hit ANY town of the trip's town list?
 *  Used for trip-town membership — every token/n-gram of the customer value is
 *  checked against the trip towns (normalized + paren aliases), so "Pune,
 *  Wagholi" hits a trip serving ["Wagholi"] even though matchTown() itself
 *  resolves city-first. Returns the matched TRIP town (ERP spelling). */
export function matchTownList(customerTownRaw: string, tripTowns: string[]): TownMatch | null {
  const rawStr = String(customerTownRaw || "").trim();
  const towns = (tripTowns || []).map((t) => String(t || "").trim()).filter(Boolean);
  if (!rawStr || !towns.length) return null;

  // keys for every trip town: normalized core, squished, full (core+parens), parens
  const keys = new Map<string, { townRaw: string; kind: "EXACT" | "PAREN" }>();
  for (const t of towns) {
    const norm = normalizeTown(t);
    const parens = parenParts(t);
    if (norm) keys.set(norm, { townRaw: t, kind: "EXACT" });
    keys.set(norm.replace(/\s+/g, ""), { townRaw: t, kind: "EXACT" });
    if (parens.length) {
      keys.set([norm, ...parens].join(" ").trim(), { townRaw: t, kind: "EXACT" });
      for (const p of parens) keys.set(p, { townRaw: t, kind: "PAREN" });
    }
    // master alias forms of this town resolve too ("Khed" ∈ ["Rajgurunagar (Khed)"])
    const m = matchTown(t);
    if (m) {
      const mn = normalizeTown(m.townRaw);
      if (mn && !keys.has(mn)) keys.set(mn, { townRaw: t, kind: "EXACT" });
      for (const [k, v] of Object.entries(TOWN_ALIASES)) {
        if (v.town === m.townRaw && !keys.has(k)) keys.set(k, { townRaw: t, kind: "EXACT" });
      }
    }
  }

  const tryKey = (key: string): TownMatch | null => {
    if (!key) return null;
    const hit = keys.get(key) || keys.get(key.replace(/\s+/g, ""));
    if (hit) return { townRaw: hit.townRaw, beltCode: beltCodeOfTown(hit.townRaw), method: hit.kind === "PAREN" ? "PAREN" : "EXACT", confidence: hit.kind === "PAREN" ? 0.9 : 0.95 };
    const a = aliasHit(key);
    if (a) {
      const hit2 = keys.get(normalizeTown(a.townRaw));
      if (hit2) return { townRaw: hit2.townRaw, beltCode: beltCodeOfTown(hit2.townRaw), method: "ALIAS", confidence: 0.8 };
    }
    return null;
  };

  const inNorm = normalizeTown(rawStr);
  const inParens = parenParts(rawStr);
  const whole = tryKey(inNorm) || tryKey([inNorm, ...inParens].join(" ").trim());
  if (whole) return whole;
  for (const p of inParens) { const hit = tryKey(p); if (hit) return hit; }

  // tokens + consecutive bigrams ("shukrawar peth" style areas)
  const tokens = rawStr.split(/[,;/·•|]+|\s+/).map((t) => normalizeTown(t)).filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.length > 2) { const hit = tryKey(t); if (hit) return { ...hit, confidence: Math.min(hit.confidence, 0.85) }; }
    if (i + 1 < tokens.length) {
      const bigram = `${t} ${tokens[i + 1]}`.trim();
      if (bigram.length > 3) { const hit = tryKey(bigram); if (hit) return { ...hit, method: "TOKEN", confidence: 0.8 }; }
    }
  }
  return null;
}

function beltCodeOfTown(masterRaw: string): TownMatch["beltCode"] {
  const m = matchTown(masterRaw);
  return m?.beltCode ?? "REST_MH";
}

/** Belt code for a customer town — "UNMAPPED" when nothing matches. */
export function beltForTown(raw: string): TownMatch["beltCode"] | "UNMAPPED" {
  return matchTown(raw)?.beltCode ?? "UNMAPPED";
}

/** Is `candidate` the same town as `master` (alias/paren aware)? Used to check
 *  a trip town list against the belt master and customer towns consistently. */
export function sameTown(candidate: string, master: string): boolean {
  const hit = matchTown(candidate);
  if (!hit) return false;
  return normalizeTown(hit.townRaw) === normalizeTown(master);
}

/** All belt master towns + aliases as {townRaw, beltCode, aliases[]} — the seed
 *  source for the route_towns table (master import). Deduped per belt. */
export function beltTownMaster(): { townRaw: string; beltCode: TownMatch["beltCode"]; aliases: string[] }[] {
  const out: { townRaw: string; beltCode: TownMatch["beltCode"]; aliases: string[] }[] = [];
  const add = (list: string[], beltCode: TownMatch["beltCode"]) => {
    for (const raw of list) {
      out.push({ townRaw: raw, beltCode, aliases: parenParts(raw).map((p) => {
        const cased = p.replace(/\b\w/g, (c) => c.toUpperCase());
        return cased;
      }) });
    }
  };
  add(PUNE_NEARBY, "PUNE");
  add(KOLHAR_NEARBY, "KOLHAR");
  add(REST_OF_MAHARASHTRA, "REST_MH");
  return out;
}
