// The basket score and the advisor. Rule-based, on real data only: the museum's wings, live prices, pool depth, Montra
// Sky's wallet clusters, holder payouts, price history. Every number it states says where it came from; nothing here
// predicts a return. The "past weeks" figure is a plain count over history with its method shown.
import { classify } from "../../server/collection.mjs";
import type { CartItem } from "../store";
import { getState } from "../store";
import { intel, isClaim, paysHolders, type Intel } from "./cart";

export const KIND_NAMES: Record<string, string> = { house: "MONTRA", east: "markets", west: "AI", ne: "memes", nw: "builders" };
const KIND_ONE: Record<string, string> = { house: "MONTRA", east: "a markets token", west: "an AI token", ne: "a meme", nw: "a builder token" };

export type Factor = { key: string; label: string; score: number; detail: string };
export type Advice = { tone: "good" | "warn" | "bad" | "info"; text: string; add?: string; remove?: string };
export type Backtest = { up: number; total: number; median: number; best: number; worst: number; from: number; days: number } | null;
export type Report = { score: number; factors: Factor[]; advice: Advice[]; backtest: Backtest; kinds: Record<string, number>; corr: number | null };

const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const pct = (x: number, dp = 0) => (x * 100).toFixed(dp) + "%";
const usdS = (n: number) => (n >= 1e6 ? "$" + (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? "$" + (n / 1e3).toFixed(1) + "K" : "$" + Math.round(n));

export function kindOf(a: string): string {
  const s = getState();
  const t = s.tokens[a];
  if (!t) return "nw";
  if (t.symbol === "MONTRA" || t.montra === "official") return "house";
  return classify(t, s.details[a]);
}

function returns(h: (number | null)[] | undefined) {
  if (!h) return null;
  const r: number[] = [];
  for (let i = 1; i < h.length; i++) { const a = h[i - 1], b = h[i]; r.push(a && b ? Math.log(b / a) : 0); }
  return r;
}
function corr(x: number[], y: number[]) {
  const n = Math.min(x.length, y.length); if (n < 24) return null;
  let mx = 0, my = 0; for (let i = 0; i < n; i++) { mx += x[i]; my += y[i]; } mx /= n; my /= n;
  let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < n; i++) { const a = x[i] - mx, b = y[i] - my; sxy += a * b; sxx += a * a; syy += b * b; }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
}

/** Hold this exact mix for 7 days from each past day with data for every token (daily closes, overlapping windows). */
export function backtest(cart: CartItem[], w: Record<string, number>, I: Record<string, Intel>, hold = 7): Backtest {
  const series = cart.map((c) => ({ w: (w[c.address] ?? 0) / 100, m: new Map((I[c.address]?.d ?? []).map(([d, p]) => [d, p])) })).filter((x) => x.w > 0);
  if (!series.length) return null;
  const days = new Set<number>(); for (const s of series) for (const d of s.m.keys()) days.add(d);
  const sorted = [...days].sort((a, b) => a - b);
  const rets: number[] = []; let from = 0;
  for (const d of sorted) {
    let r = 0, ok = true;
    for (const s of series) { const a = s.m.get(d), b = s.m.get(d + hold); if (!a || !b) { ok = false; break; } r += s.w * (b / a); }
    if (!ok) continue;
    if (!from) from = d;
    rets.push(r - 1);
  }
  if (rets.length < 3) return null;
  const srt = [...rets].sort((a, b) => a - b);
  return { up: rets.filter((r) => r > 0).length, total: rets.length, median: srt[Math.floor(srt.length / 2)], best: srt[srt.length - 1], worst: srt[0], from: from * 86400e3, days: hold };
}

export function analyse(cart: CartItem[], w: Record<string, number>): Report {
  const I = intel()?.tokens ?? {};
  const s = getState();
  const items = cart.map((c) => ({ a: c.address, w: (w[c.address] ?? 0) / 100, x: I[c.address], t: s.tokens[c.address], kind: kindOf(c.address) }));
  const sym = (a: string) => "$" + (s.tokens[a]?.symbol ?? I[a]?.s ?? a.slice(0, 6));
  const advice: Advice[] = [];
  const factors: Factor[] = [];
  if (!items.length) {
    return { score: 0, factors: [], advice: [{ tone: "info", text: "Your basket is empty. Walk the wings and pick up anything that catches your eye, or start from one of the ready-made baskets below." }], backtest: null, kinds: {}, corr: null };
  }
  // 1. spread across the wings
  const kinds: Record<string, number> = {};
  for (const i of items) kinds[i.kind] = (kinds[i.kind] ?? 0) + i.w;
  const H = -Object.values(kinds).filter((v) => v > 0).reduce((x, v) => x + v * Math.log(v), 0);
  const spread = items.length < 2 ? 0 : clamp(H / Math.log(Math.min(5, items.length)));
  factors.push({ key: "spread", label: "Spread across wings", score: spread, detail: Object.entries(kinds).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${pct(v)} ${KIND_NAMES[k]}`).join(" · ") });
  // 2. liquidity: what it takes to move each token 2%, weighted
  const liq = items.reduce((x, i) => x + i.w * clamp(Math.log10(Math.max(1, i.x?.depth2 ?? 0)) / Math.log10(3000)), 0);
  const thin = items.filter((i) => (i.x?.depth2 ?? 0) < 120 && i.x?.depth2 !== undefined);
  factors.push({ key: "liq", label: "Liquidity", score: liq, detail: `Weighted 2% depth ${usdS(items.reduce((x, i) => x + i.w * (i.x?.depth2 ?? 0), 0))}` });
  // 3. insiders: share of supply in wallets linked by transfers (Montra Sky bubble maps)
  const known = items.filter((i) => i.x?.cluster);
  const linked = known.length ? known.reduce((x, i) => x + i.w * ((i.x!.cluster!.linkedPct ?? 0) + (i.x!.cluster!.creator ?? 0)), 0) / known.reduce((x, i) => x + i.w, 0) : null;
  factors.push({ key: "insiders", label: "Insider clusters", score: linked === null ? 0.5 : clamp(1 - linked / 35), detail: linked === null ? "Cluster data not loaded" : `${linked.toFixed(1)}% of supply sits in linked wallets (weighted)` });
  // 4. holder rewards: a composite collects what its claim legs pay holders
  const yieldYr = items.reduce((x, i) => x + (paysHolders(i.x) && i.x?.rewardsUsdDay && i.x.mc ? i.w * (i.x.rewardsUsdDay * 365) / i.x.mc : 0), 0);
  const payers = items.filter((i) => paysHolders(i.x));
  factors.push({ key: "rewards", label: "Holder rewards", score: clamp(yieldYr / 0.15), detail: payers.length ? `${payers.length} pay holders · ≈${pct(yieldYr, 1)} a year at the last 24 h’s volume` : "None of these pay holders right now" });
  // 5. age and holders
  const age = items.reduce((x, i) => x + i.w * clamp(((Date.now() - (i.t?.launchedAt ?? i.x?.launchedAt ?? Date.now())) / 86400e3) / 30) * 0.5 + i.w * clamp(Math.log10(Math.max(1, i.t?.holders ?? i.x?.holders ?? 1)) / Math.log10(3000)) * 0.5, 0);
  factors.push({ key: "age", label: "Age and holders", score: age, detail: `Weighted ${Math.round(items.reduce((x, i) => x + i.w * (Date.now() - (i.t?.launchedAt ?? Date.now())) / 86400e3, 0))} days old, ${Math.round(items.reduce((x, i) => x + i.w * (i.t?.holders ?? 0), 0)).toLocaleString("en-US")} holders` });
  // 6. moving together: weighted mean pairwise correlation of hourly returns over 7 days
  const R = items.map((i) => returns(i.x?.h));
  let cs = 0, cw = 0, worst: { a: string; b: string; r: number } | null = null;
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
    const a = R[i], b = R[j]; if (!a || !b) continue;
    const r = corr(a, b); if (r === null) continue;
    const ww = items[i].w * items[j].w; cs += r * ww; cw += ww;
    if (!worst || r > worst.r) worst = { a: items[i].a, b: items[j].a, r };
  }
  const avgCorr = cw > 0 ? cs / cw : null;
  factors.push({ key: "corr", label: "Moves independently", score: avgCorr === null ? 0.5 : clamp(1 - avgCorr / 0.7), detail: avgCorr === null ? "Needs two tokens with a week of trades" : `Average correlation ${avgCorr.toFixed(2)} (hourly, 7 days)` });
  // 7. one token carrying it
  const top = items.reduce((m, i) => (i.w > m.w ? i : m), items[0]);
  const hhi = items.reduce((x, i) => x + i.w * i.w, 0);
  factors.push({ key: "single", label: "Not one token", score: items.length < 2 ? 0 : clamp(1 - (top.w - 0.2) / 0.5), detail: `Biggest: ${sym(top.a)} at ${pct(top.w)} · effective ${(1 / hhi).toFixed(1)} tokens` });

  const WEIGHT: Record<string, number> = { spread: 1.2, liq: 1.2, insiders: 1.3, rewards: 0.6, age: 0.7, corr: 0.8, single: 1.2 };
  const score = Math.round((100 * factors.reduce((x, f) => x + f.score * WEIGHT[f.key], 0)) / factors.reduce((x, f) => x + WEIGHT[f.key], 0));

  // ---------------------------------------------------------------- what a person would say
  const inCart = new Set(items.map((i) => i.a));
  const best = (kind: string) => Object.values(I).filter((x) => !inCart.has(x.a) && kindOf(x.a) === kind && x.route?.length && (x.cluster?.linkedPct ?? 0) < 20 && (x.depth2 ?? 0) > 150)
    .sort((a, b) => (b.depth2 ?? 0) + (b.mc ?? 0) / 1000 - ((a.depth2 ?? 0) + (a.mc ?? 0) / 1000))[0];
  const heavy = Object.entries(kinds).sort((a, b) => b[1] - a[1])[0];
  if (items.length >= 2 && heavy[1] >= 0.6) {
    const want = (["nw", "east", "west", "ne", "house"] as const).find((k) => k !== heavy[0] && !kinds[k]) ?? "nw";
    const pick = best(want);
    advice.push({ tone: "warn", text: `You're ${pct(heavy[1])} ${KIND_NAMES[heavy[0]]}. Want ${KIND_ONE[want]} to balance it?${pick ? ` ${pick.s} is the deepest one${pick.cluster ? " with a clean holder map" : ""}.` : ""}`, add: pick?.a });
  }
  for (const i of items) {
    const c = i.x?.cluster;
    const lp = c ? c.linkedPct + (c.creator ?? 0) : 0;
    if (c && lp >= 25) advice.push({ tone: "bad", text: `${sym(i.a)} has ${lp.toFixed(0)}% of its supply in wallets linked by transfers${c.creator ? " (creator included)" : ""}. I'd skip it.`, remove: i.a });
  }
  if (items.length >= 2 && top.w >= 0.4) advice.push({ tone: "warn", text: `${sym(top.a)} is ${pct(top.w)} of the basket. If it has a bad day, so does the whole thing. I'd keep any one token under a third.` });
  for (const i of thin.slice(0, 2)) advice.push({ tone: "warn", text: `${sym(i.a)} is thin: about ${usdS(i.x!.depth2!)} moves its price 2%. Fine as a small slice, painful as a big one.` });
  for (const i of items.filter((i) => i.x && !i.x.route?.length)) advice.push({ tone: "bad", text: `${sym(i.a)} has no pool path from HYPE, so nobody can zap into the composite. Buyers would have to bring every token themselves.`, remove: i.a });
  for (const i of items.filter((i) => i.x?.copycatOf)) advice.push({ tone: "bad", text: `Careful: there's a bigger ${sym(i.a)} on Montra. This address isn't the main one.`, remove: i.a });
  const claims = items.filter((i) => isClaim(i.x));
  if (payers.length) advice.push({ tone: "good", text: `${payers.map((p) => sym(p.a)).join(", ")} ${payers.length === 1 ? "pays" : "pay"} holders from every trade: about ${pct(yieldYr, 1)} a year on this basket at the last 24 h’s volume. The composite collects it for everyone who holds it.` });
  if (claims.length) advice.push({ tone: "info", text: `Every Montra launch pays its holders, so I flagged all ${claims.length} launch${claims.length === 1 ? "" : "es"} as claim legs and added the tokens their rewards arrive in. Unflagged, those rewards would be stranded for good.` });
  if (worst && worst.r > 0.75) advice.push({ tone: "info", text: `${sym(worst.a)} and ${sym(worst.b)} moved almost in step this week (correlation ${worst.r.toFixed(2)}). Owning both is close to owning one twice.` });
  const young = items.filter((i) => i.t && Date.now() - i.t.launchedAt < 7 * 86400e3);
  for (const i of young.slice(0, 1)) advice.push({ tone: "info", text: `${sym(i.a)} is ${Math.max(1, Math.round((Date.now() - i.t!.launchedAt) / 86400e3))} days old with ${(i.t!.holders ?? 0).toLocaleString("en-US")} holders. New is fine; I'd size it small.` });
  if (!payers.length && items.length >= 3) {
    const p = Object.values(I).filter((x) => !inCart.has(x.a) && paysHolders(x) && (x.depth2 ?? 0) > 150 && (x.cluster?.linkedPct ?? 0) < 20).sort((a, b) => (b.rewardsUsdDay ?? 0) / (b.mc || 1) - (a.rewardsUsdDay ?? 0) / (a.mc || 1))[0];
    if (p) advice.push({ tone: "info", text: `Nothing here pays holders. ${p.s} does, and a composite collects that for everyone who holds it.`, add: p.a });
  }
  if (score >= 72 && advice.every((a) => a.tone === "good" || a.tone === "info")) advice.unshift({ tone: "good", text: "This is a well-built basket: spread out, liquid enough, and no wallet cluster carrying it." });
  if (items.length === 1) advice.unshift({ tone: "info", text: "One token is a token, not a basket. Add a few from other wings." });
  return { score, factors, advice: advice.slice(0, 6), backtest: backtest(cart, w, I), kinds, corr: avgCorr };
}

/** Ready-made baskets from the same rules the advisor uses. */
export function readyMade(): { key: string; title: string; text: string; tokens: string[] }[] {
  const I = intel()?.tokens ?? {};
  const s = getState();
  const clean = Object.values(I).filter((x) => x.route?.length && !x.copycatOf && (x.cluster?.linkedPct ?? 0) + (x.cluster?.creator ?? 0) < 20 && (x.depth2 ?? 0) > 100);
  const onShow = new Set(s.placements.map((p) => p.address));
  const pool = clean.filter((x) => onShow.has(x.a));
  const byDepth = [...pool].sort((a, b) => (b.depth2 ?? 0) - (a.depth2 ?? 0));
  const out = [];
  // one of each wing: the deepest clean token in every kind
  const each: string[] = [];
  for (const k of ["house", "east", "west", "ne", "nw"]) { const t = byDepth.find((x) => kindOf(x.a) === k && !each.includes(x.a)); if (t) each.push(t.a); }
  for (const t of byDepth) { if (each.length >= 8) break; if (!each.includes(t.a)) each.push(t.a); }
  out.push({ key: "spread", title: "One of each wing", text: "The deepest clean token from every wing, topped up to eight.", tokens: each });
  const payers = pool.filter((x) => paysHolders(x) && (x.rewardsUsdDay ?? 0) > 0).sort((a, b) => (b.rewardsUsdDay ?? 0) / (b.mc || 1) - (a.rewardsUsdDay ?? 0) / (a.mc || 1)).slice(0, 7).map((x) => x.a);
  if (payers.length >= 3) out.push({ key: "payers", title: "The payers", text: "Tokens that pay their holders, so the composite collects for you.", tokens: payers });
  const chips = s.order.filter((a) => onShow.has(a) && pool.some((x) => x.a === a)).slice(0, 8);
  out.push({ key: "chips", title: "Blue chips", text: "The eight biggest exhibits with clean holder maps.", tokens: chips });
  const quiet = [...pool].sort((a, b) => (a.cluster?.linkedPct ?? 99) - (b.cluster?.linkedPct ?? 99)).filter((x) => (x.holders ?? 0) > 400).slice(0, 8).map((x) => x.a);
  out.push({ key: "quiet", title: "Fewest insiders", text: "The most widely held, by Montra Sky's holder maps.", tokens: quiet });
  return out.filter((b) => b.tokens.length >= 3);
}
