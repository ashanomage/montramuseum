// The museum's collection and its wing indexes. Shared by the VPS (which re-ranks the museum and keeps index history)
// and by the browser (which recomputes the live value of every wing between server ticks).
// Plain JS so Node runs it as is; the client imports it through Vite.

export const WINGS = ["rotunda", "vault", "east", "west", "ne", "nw"];
export const INDEX_NAMES = {
  rotunda: "The Rotunda",
  vault: "The Vault",
  east: "The Trading Floor",
  west: "The AI Wing",
  ne: "The Meme Wing",
  nw: "The Builders’ Hall",
  museum: "The Museum",
};
/** Ticker-style symbols for the wing indexes (what a visitor would likely call the composite). */
export const INDEX_SYMBOLS = { rotunda: "HOUSE", vault: "VAULT", east: "FLOOR", west: "AIWING", ne: "MEMES", nw: "BUILD", museum: "MUSEUM" };
/** A share of every index started at $100 on its first bell. */
export const START_VALUE = 100;

const KW = {
  ai: /\b(ai|agent|agents|agentic|model|models|intelligence|gpt|neural|llm|autonomous|bot|bots|agi|machine|reasoning|inference|compute)\b/i,
  meme: /\b(cat|cats|dog|dogs|meme|memes|pepe|frog|bird|meow|ape|monkey|bear|bull|fish|lion|chameleon|egg|eggs|kitty|doge|inu|shib|animal|beast|panther|heron|kat|longcat|blob|mascot|shitcoins?|lol|degen)\b/i,
  markets: /\b(perp|perps|trad(e|es|ing|er|ers)|market|markets|dex|swap|swaps|amm|liquid|liquidity|exchange|order ?book|outcome|predict|lend|lending|yield|leverage|desk|futures|options|bet|casino|staking|vault|vaults|funding|rfq|spread)\b/i,
};

/** Wings: the AI Wing, the Trading Floor, the Meme Wing, and the Builders' Hall for protocols, privacy and tools. */
export function classify(t, d) {
  const desc = `${d?.description ?? ""} ${d?.metadata?.description ?? ""}`.trim();
  const s = `${t.name} ${t.symbol} ${desc}`;
  if (KW.ai.test(s)) return "west";
  if (KW.meme.test(`${t.name} ${t.symbol}`) || KW.meme.test(desc)) return "ne";
  if (KW.markets.test(s)) return "east";
  if (desc.length < 28) return "ne"; // no story to tell: it's a meme
  return "nw";
}

const isMontra = (t) => t.montra === "official" || t.symbol === "MONTRA";

/**
 * MONTRA under the dome, ranks 2-11 in the Vault (in rank order), the rest in their wings (10 each, overflow to the
 * nearest gap). With `prev`, a token that is still on show keeps its wing slot, so a re-rank only moves what must move:
 * newcomers take the slots of the tokens they overtook.
 */
export function arrange(tokens, details, daily, prev) {
  const out = [];
  const montra = tokens.find(isMontra) ?? tokens[0];
  const rankOf = (t) => tokens.indexOf(t) + 1;
  out.push({ address: montra.address, wing: "rotunda", slot: 0, rank: rankOf(montra) });
  const rest = tokens.filter((t) => t !== montra);
  rest.slice(0, 10).forEach((t, i) => out.push({ address: t.address, wing: "vault", slot: i + 1, rank: rankOf(t) }));
  const wingToks = rest.slice(10);
  const taken = { east: new Set(), west: new Set(), ne: new Set(), nw: new Set() };
  const placed = new Set();
  // 1. stay where you were (same wing, same slot) if you are still in the wings
  if (prev?.length) {
    const before = new Map(prev.filter((p) => taken[p.wing]).map((p) => [p.address, p]));
    for (const t of wingToks) {
      const p = before.get(t.address);
      if (!p || taken[p.wing].has(p.slot) || p.slot > 9) continue;
      taken[p.wing].add(p.slot);
      placed.add(t.address);
      out.push({ address: t.address, wing: p.wing, slot: p.slot, rank: rankOf(t) });
    }
  }
  // 2. newcomers by what they are, then overflow (the Builders' Hall takes the rest first)
  const free = (w) => { for (let i = 0; i < 10; i++) if (!taken[w].has(i)) return i; return -1; };
  const later = [];
  for (const t of wingToks) {
    if (placed.has(t.address)) continue;
    const w = classify(t, details?.[t.address]);
    const s = free(w);
    if (s >= 0) { taken[w].add(s); out.push({ address: t.address, wing: w, slot: s, rank: rankOf(t) }); }
    else later.push(t);
  }
  for (const t of later) {
    const w = ["nw", "east", "ne", "west"].find((x) => free(x) >= 0);
    if (!w) break;
    const s = free(w);
    taken[w].add(s);
    out.push({ address: t.address, wing: w, slot: s, rank: rankOf(t) });
  }
  if (daily) out.push({ address: daily, wing: "daily", slot: -1, rank: tokens.findIndex((t) => t.address === daily) + 1 });
  return out;
}

/** The exhibit of the day: one of the 50, the same for everyone on a given UTC day, never MONTRA. */
export function pickDaily(tokens, now = Date.now()) {
  const pool = tokens.filter((t) => !isMontra(t));
  const day = Math.floor(now / 86400000);
  let h = day * 2654435761;
  h = (h ^ (h >>> 13)) >>> 0;
  return pool[h % pool.length].address;
}

// ------------------------------------------------------------------------------------------------ wing indexes
// An index share works like a composite share: a fixed number of each member token. It is rebuilt only when the
// wing's membership changes (a re-rank moved a token in or out); then every member gets an equal share of the value
// at that moment, and the value carries on unbroken. Between rebuilds the mix drifts with prices, as a composite does.

/** Members of each wing index from a set of placements (exhibits with a price). */
export function wingMembers(placements, priceOf) {
  const m = {};
  for (const w of WINGS) m[w] = [];
  for (const p of placements) if (m[p.wing] && priceOf(p.address) > 0) m[p.wing].push(p.address);
  return m;
}

/** Value of one share: sum of units x price. Members with no price count at their last known price. */
export function shareValue(units, priceOf) {
  let v = 0;
  for (const [a, u] of Object.entries(units)) v += u * (priceOf(a) || 0);
  return v;
}

/** Units for an equal-weight share worth `value` today. */
export function equalUnits(members, value, priceOf) {
  const u = {};
  const n = members.length || 1;
  for (const a of members) { const p = priceOf(a); if (p > 0) u[a] = (value / n) / p; }
  return u;
}

/** Weight of each member now, by value. */
export function weightsNow(units, priceOf) {
  const v = shareValue(units, priceOf) || 1;
  const w = {};
  for (const [a, u] of Object.entries(units)) w[a] = (u * (priceOf(a) || 0)) / v;
  return w;
}

/** The Museum index: a share holds a fixed number of shares of each wing index (equal value when it began). */
export function museumValue(wingUnits, wingValues) {
  let v = 0;
  for (const [w, u] of Object.entries(wingUnits)) v += u * (wingValues[w] || 0);
  return v;
}

/** Token amount (decimal) to base units as a BigInt string, rounded down to 6 significant digits. */
export function toUnits(amount, decimals = 18) {
  if (!(amount > 0)) return "0";
  const s = Number(amount.toPrecision(6));
  const [m, e] = s.toExponential(5).split("e");
  const mant = BigInt(m.replace(".", ""));      // 6 digits
  const exp = Number(e) - 5 + decimals;
  if (exp >= 0) return (mant * 10n ** BigInt(exp)).toString();
  return (mant / 10n ** BigInt(-exp)).toString();
}
