// The visitor's basket: what they picked up in the museum, kept for the visit (localStorage), and the recipe it makes.
import { getState, setState, toast, type CartItem } from "../store";
import { toUnits } from "../../server/collection.mjs";
import { IDX } from "../idx/idx";

export const WHYPE = "0xba876237b0f021a6c6d852d6c26e107997cc5e81";
export const NATIVE = "0x0000000000000000000000000000000000000000";
export const MAX_ASSETS = 16;
export const MIN_UNITS = 1_000_000n;

export type Intel = {
  a: string; s: string; n?: string; img?: string; mc?: number; v24?: number; holders?: number; launchedAt?: number; rk?: string;
  quote?: string; quoteAddr?: string; decimals?: number; route?: unknown[] | null; rewardAsset?: string | null; blocked?: unknown; launch?: boolean;
  depth2?: number; rewardsUsdDay?: number; lastPayout?: number; copycatOf?: { a: string; mc: number }; twins?: number;
  cluster?: { linkedPct: number; biggest: number; groups: number; top10?: number; creator?: number; inPool?: number };
  h?: (number | null)[]; d?: [number, number][];
};
export type IntelFile = { at: number; hourEnd: number; tokens: Record<string, Intel> };

let intelP: Promise<IntelFile | null> | null = null;
let intelV: IntelFile | null = null;
export function loadIntel() {
  intelP ??= fetch(IDX + "/api/idx/intel").then((r) => (r.ok ? r.json() : null)).then((j) => (intelV = j)).catch(() => null);
  // a failed load may be retried next time the basket opens
  intelP.then((j) => { if (!j) intelP = null; });
  return intelP;
}
export const intel = () => intelV;

// ------------------------------------------------------------------------------------------------ actions
export function inCart(a: string) { return getState().cart.some((c) => c.address === a); }

export function addToCart(address: string, wing?: string, quiet = false) {
  const s = getState();
  if (s.cart.some((c) => c.address === address)) { if (!quiet) toast({ kicker: "Already in your basket", title: s.tokens[address]?.symbol ? "$" + s.tokens[address].symbol : "That token" }, 2600); return false; }
  if (s.cart.length >= MAX_ASSETS) { if (!quiet) toast({ kicker: "Basket full", title: "16 tokens is the most a composite holds", text: "Take one out at the checkout to make room." }); return false; }
  setState({ cart: [...s.cart, { address, wing, addedAt: Date.now() }] });
  return true;
}
export function removeFromCart(address: string) {
  setState((s) => ({ cart: s.cart.filter((c) => c.address !== address) }));
}
export function clearCart() { setState({ cart: [] }); }
export function setCart(items: CartItem[]) { setState({ cart: items.slice(0, MAX_ASSETS) }); }
export function setWeight(address: string, w: number | undefined) {
  setState((s) => ({ cart: s.cart.map((c) => (c.address === address ? { ...c, w } : c)) }));
}

/** Every priced exhibit of a wing (an index's members), into the basket. Returns how many went in. */
export function addWing(wing: string): string[] {
  const s = getState();
  const members = s.idx?.indexes?.[wing]?.members?.map((m) => m.a) ?? s.placements.filter((p) => p.wing === wing).map((p) => p.address);
  const added: string[] = [];
  for (const a of members) {
    if (getState().cart.length >= MAX_ASSETS) break;
    if (addToCart(a, wing, true)) added.push(a);
  }
  return added;
}

// ------------------------------------------------------------------------------------------------ weights
/** Weights in % that always sum to 100: fixed ones as set, the rest share what is left equally. */
export function weights(cart: CartItem[]): Record<string, number> {
  const out: Record<string, number> = {};
  const fixed = cart.filter((c) => c.w !== undefined);
  const free = cart.filter((c) => c.w === undefined);
  let used = fixed.reduce((x, c) => x + (c.w ?? 0), 0);
  if (used > 100 || (!free.length && used !== 100)) {
    // scale the fixed ones to fit
    const k = used > 0 ? (free.length ? 100 / used : 100 / used) : 1;
    for (const c of fixed) out[c.address] = (c.w ?? 0) * (free.length && used > 100 ? k * 0.999 : k);
    used = Object.values(out).reduce((a, b) => a + b, 0);
  } else for (const c of fixed) out[c.address] = c.w ?? 0;
  const rest = Math.max(0, 100 - used);
  for (const c of free) out[c.address] = rest / free.length;
  return out;
}

export function weightsByCap(cart: CartItem[], cap = 25): Record<string, number> {
  const s = getState();
  let w: Record<string, number> = {};
  const mc = (a: string) => s.tokens[a]?.marketCapUsd ?? intelV?.tokens[a]?.mc ?? 0;
  const tot = cart.reduce((x, c) => x + mc(c.address), 0) || 1;
  for (const c of cart) w[c.address] = (mc(c.address) / tot) * 100;
  // cap and hand the excess to the rest, a few passes
  for (let i = 0; i < 8; i++) {
    const over = Object.entries(w).filter(([, v]) => v > cap);
    if (!over.length) break;
    const extra = over.reduce((x, [, v]) => x + v - cap, 0);
    const under = Object.entries(w).filter(([, v]) => v < cap);
    const ut = under.reduce((x, [, v]) => x + v, 0) || 1;
    const n: Record<string, number> = {};
    for (const [a, v] of Object.entries(w)) n[a] = v > cap ? cap : v + (extra * v) / ut;
    w = n;
  }
  return w;
}

// ------------------------------------------------------------------------------------------------ the recipe
export type Leg = {
  address: string; symbol: string; decimals: number; weight: number; priceUsd: number; units: bigint; usd: number;
  claim: boolean; reward: boolean; rewardFor: string[]; warnings: { kind: "route" | "price" | "copycat" | "blocked" | "floor"; text: string }[];
};
export type Recipe = { legs: Leg[]; sorted: Leg[]; claimMask: bigint; shareUsd: number; problems: string[]; ok: boolean };

const SYM: Record<string, string> = { [WHYPE]: "WHYPE", "0xe45a355d9e9cad2ad85f2d03e3ee3102a036acf0": "KNTQ", "0x063f7cc5339f92a5fd7baf3d22233044fda1f327": "MONTRA" };

/**
 * Every Montra launch pays its holders (contracts included), so a launch leg must be a claim leg or its rewards are
 * stranded for good; its reward token must be in the list too. (Montra's own indexer marks unflagged launches "stranded".)
 */
export const isClaim = (x?: Intel) => !!x && !!x.launch && x.rewardAsset !== undefined && x.rewardAsset !== null;
/** Pays holders right now (fees from trading flow to them). */
export const paysHolders = (x?: Intel) => !!x && (x.rk === "holders" || x.rk === "splitter") && (x.rewardsUsdDay ?? 0) > 0;

export function buildRecipe(cart: CartItem[], w: Record<string, number>, shareUsd: number, priceOf: (a: string) => number): Recipe {
  const I = intelV?.tokens ?? {};
  const s = getState();
  const problems: string[] = [];
  const legs: Leg[] = cart.map((c) => {
    const x = I[c.address];
    const t = s.tokens[c.address];
    const price = priceOf(c.address);
    const decimals = x?.decimals ?? 18;
    const weight = w[c.address] ?? 0;
    const usd = (shareUsd * weight) / 100;
    const units = price > 0 ? BigInt(toUnits(usd / price, decimals)) : 0n;
    const warnings: Leg["warnings"] = [];
    if (!(price > 0)) warnings.push({ kind: "price", text: "No live price, so its share of the value can't be set." });
    if (x && !x.route?.length) warnings.push({ kind: "route", text: "No pool path from HYPE: the zap can't buy it, so buyers mint in kind." });
    if (x?.copycatOf) warnings.push({ kind: "copycat", text: `Another $${x.s} is bigger (${short(x.copycatOf.a)}). Make sure this is the one you mean.` });
    if (x?.blocked) warnings.push({ kind: "blocked", text: "The composites site flags this token." });
    if (price > 0 && units < MIN_UNITS) warnings.push({ kind: "floor", text: "Too small for one share: raise the price per share or its weight." });
    return { address: c.address, symbol: t?.symbol ?? x?.s ?? short(c.address), decimals, weight, priceUsd: price, units, usd, claim: isClaim(x), reward: false, rewardFor: [], warnings };
  });
  // reward legs: every claim leg's reward token must be held too
  for (const l of legs.filter((l) => l.claim)) {
    const r = (I[l.address]?.rewardAsset ?? "").toLowerCase();
    const asset = r === NATIVE ? WHYPE : r;
    if (!asset) continue;
    let host = legs.find((y) => y.address === asset);
    if (!host) {
      host = { address: asset, symbol: SYM[asset] ?? I[asset]?.s ?? short(asset), decimals: 18, weight: 0, priceUsd: priceOf(asset), units: MIN_UNITS, usd: 0, claim: false, reward: true, rewardFor: [], warnings: [] };
      legs.push(host);
    }
    host.rewardFor.push(l.symbol);
  }
  if (legs.length > MAX_ASSETS) problems.push(`A composite holds at most ${MAX_ASSETS} tokens; this one needs ${legs.length} (reward tokens included).`);
  if (!legs.filter((l) => !l.reward).length) problems.push("The basket is empty.");
  for (const l of legs) for (const wn of l.warnings) if (wn.kind === "price" || wn.kind === "floor") problems.push(`$${l.symbol}: ${wn.text}`);
  const sorted = [...legs].sort((a, b) => (BigInt(a.address) < BigInt(b.address) ? -1 : 1));
  let claimMask = 0n;
  sorted.forEach((l, i) => { if (l.claim) claimMask |= 1n << BigInt(i); });
  return { legs, sorted, claimMask, shareUsd: legs.reduce((x, l) => x + l.usd, 0), problems, ok: problems.length === 0 };
}

export const short = (a?: string) => (a ? a.slice(0, 6) + "…" + a.slice(-4) : "");
