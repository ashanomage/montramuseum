// One small global store (no library): the collection, live numbers, and what the visitor is doing.
import { useSyncExternalStore } from "react";
import { arrange, fetchDetail, fetchStats, fetchTop, pickDaily, type Detail, type Placement, type Stats, type Token } from "./data";
import type { Collection, IdxNow } from "./idx/idx";

export type CartItem = { address: string; wing?: string; addedAt: number; w?: number };
export type Toast = { id: number; kicker: string; title: string; text?: string };

export type State = {
  ready: boolean;
  error: string | null;
  tokens: Record<string, Token>;
  details: Record<string, Detail>;
  order: string[];               // addresses by live market cap
  placements: Placement[];
  stats: Stats | null;
  updatedAt: number;
  selected: string | null;       // address whose panel is open
  focus: Placement | null;       // exhibit the camera is looking at
  room: string;
  entered: boolean;
  /** every shader compiled (off the main thread) and the environment captured: safe to enter */
  warm: boolean;
  directory: boolean;
  catalogue: boolean;
  loadProgress: number;
  goto: { address: string; wing: string; t: number } | null;
  fading: boolean;
  map: boolean;
  gotoPoint: { x: number; z: number; yaw: number; t: number } | null;
  /** wing indexes from the VPS (values, members, sparklines) */
  idx: IdxNow | null;
  idxAt: number;
  /** which index panel is open: a wing key or "museum" */
  indexPanel: string | null;
  /** the visitor's basket, kept for the visit */
  cart: CartItem[];
  checkout: boolean;
  /** the buy / sell panel, open on this token */
  trade: { address: string; side: "buy" | "sell" } | null;
  /** name and symbol to start the checkout with (a wing launched from its index) */
  launchPreset: { name: string; symbol: string } | null;
  /** shopping mode: third person with a trolley */
  shop: boolean;
  collection: Pick<Collection, "version" | "at" | "next" | "every" | "moves" | "movedAt"> | null;
  toasts: Toast[];
  /** shopping mode: what pressing E (or the Grab button) would do here */
  /** the visitor's connected wallet (chain/session.ts keeps the provider) */
  wallet: { address: string; name: string; hype: number | null } | null;
  shopPrompt: { kind: "grab" | "desk" | "busy" | "load"; address?: string; label: string } | null;
};

let state: State = {
  ready: false, error: null, tokens: {}, details: {}, order: [], placements: [], stats: null, updatedAt: 0,
  selected: null, focus: null, room: "vestibule", entered: false, directory: false, catalogue: false, loadProgress: 0, warm: false, goto: null, fading: false, map: false, gotoPoint: null,
  idx: null, idxAt: 0, indexPanel: null, cart: loadCart(), checkout: false, trade: null, launchPreset: null, shop: true, collection: null, toasts: [], shopPrompt: null, wallet: null,
};
function loadCart(): CartItem[] {
  try { const c = JSON.parse(sessionStorage.getItem("museum.cart") ?? localStorage.getItem("museum.cart") ?? "[]"); return Array.isArray(c) ? c.filter((x) => /^0x[0-9a-f]{40}$/.test(x?.address)) : []; } catch { return []; }
}
let toastId = 0;
export function toast(t: Omit<Toast, "id">, ms = 6500) {
  const id = ++toastId;
  setState((s) => ({ toasts: [...s.toasts.slice(-2), { ...t, id }] }));
  setTimeout(() => setState((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })), ms);
}
const subs = new Set<() => void>();
export const getState = () => state;
export function setState(p: Partial<State> | ((s: State) => Partial<State>)) {
  const prev = state;
  state = { ...state, ...(typeof p === "function" ? p(state) : p) };
  if (state.cart !== prev.cart) { try { localStorage.setItem("museum.cart", JSON.stringify(state.cart)); } catch { /* private mode */ } }
  subs.forEach((f) => f());
}
const subscribe = (f: () => void) => (subs.add(f), () => subs.delete(f));
export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore(subscribe, () => sel(state), () => sel(state));
}

async function pool<I>(items: I[], n: number, f: (x: I) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await f(items[i++]); }));
}

type Snapshot = { at: number; tokens: Token[]; details: Record<string, Detail>; stats: Stats | null };

/** Placements from the VPS (the museum re-ranks itself there); until it answers, worked here from the same rules. */
let served: Placement[] | null = null;
export function useServedPlacements(c: Collection, first: boolean) {
  served = c.placements;
  const s = getState();
  const coll = { version: c.version, at: c.at, next: c.next, every: c.every, moves: c.moves, movedAt: c.movedAt };
  if (!s.ready) { setState({ collection: coll }); return; }
  const key = (ps: Placement[]) => ps.map((p) => `${p.wing}:${p.slot}:${p.address}`).sort().join("|");
  if (key(s.placements) === key(c.placements)) { setState({ collection: coll }); return; }
  setState({ placements: c.placements, collection: coll });
  // a token new to the visitor: fetch what its wall needs
  for (const p of c.placements) if (!s.tokens[p.address] || !s.details[p.address]) {
    fetchDetail(p.address).then((d) => setState((st) => ({ tokens: { ...st.tokens, [p.address]: st.tokens[p.address] ?? d }, details: { ...st.details, [p.address]: d } }))).catch(() => {});
  }
  if (!first && c.moves.length) onMoves?.(c);
}
let onMoves: ((c: Collection) => void) | null = null;
export const setOnMoves = (f: (c: Collection) => void) => (onMoves = f);

function open(top: Token[], details: Record<string, Detail>, stats: Stats | null) {
  const tokens: Record<string, Token> = { ...getState().tokens };
  top.forEach((t) => (tokens[t.address] = t));
  const placements = served ?? arrange(top, details, pickDaily(top));
  setState({ tokens, order: top.map((t) => t.address), stats: stats ?? getState().stats, details: { ...getState().details, ...details }, placements, ready: true, updatedAt: Date.now() });
}

export async function boot() {
  // which token stands where comes from the VPS (it re-ranks the museum every 30 min); give it a moment to answer
  const firstColl = import("./idx/idx").then((m) => new Promise<void>((res) => {
    m.startCollection((c, first) => { useServedPlacements(c, first); res(); });
    m.startIndexes();
    setTimeout(res, 1500);
  }));
  // The live API can be slow; a snapshot taken at deploy time opens the doors at once, then everything goes live.
  const snap: Promise<Snapshot | null> = fetch("/museum/snapshot.json").then((r) => (r.ok ? r.json() : null)).then(async (s) => { await firstColl; return s; }).catch(() => null);
  const live = (async () => {
    const [top, stats] = await Promise.all([fetchTop(), fetchStats().catch(() => null)]);
    return { top, stats };
  })();
  // open the doors on the snapshot at once (it is on the same host, ~100 ms); live numbers replace it as they land
  snap.then((s) => { if (s && s.tokens?.length && !getState().ready) open(s.tokens, s.details, s.stats); });
  try {
    const { top, stats } = await live;
    const details: Record<string, Detail> = {};
    const all = pool(top, 10, async (t) => {
      try { details[t.address] = await fetchDetail(t.address); } catch { /* the exhibit still shows list data */ }
    });
    if (!getState().ready) {
      // arrange with what arrived in 6 s; the rest fills in as it lands
      await Promise.race([all, new Promise((r) => setTimeout(r, 6000))]);
      const s = await snap;
      open(top, { ...(s?.details ?? {}), ...details }, stats);
    } else {
      setState((st) => {
        const tokens = { ...st.tokens };
        top.forEach((t) => (tokens[t.address] = t));
        return { tokens, order: top.map((t) => t.address), stats: stats ?? st.stats, updatedAt: Date.now() };
      });
    }
    all.then(() => setState((st) => ({ details: { ...st.details, ...details } })));
  } catch {
    if (!getState().ready) {
      setState({ error: "The museum couldn't reach the Montra API. Check your connection and reload." });
      return;
    }
  }
  // live: market caps, prices, holders, burns every 15 s; descriptions and stats every 5 min; site totals every minute
  setInterval(refresh, 15000);
  setInterval(refreshDetails, 300000);
  setInterval(() => fetchStats().then((stats) => setState({ stats })).catch(() => {}), 60000);
}

async function refresh() {
  try {
    const top = await fetchTop();
    setState((s) => {
      const tokens = { ...s.tokens };
      top.forEach((t) => (tokens[t.address] = t));
      return { tokens, order: top.map((t) => t.address), updatedAt: Date.now() };
    });
    // exhibits that slipped out of the live top 50 keep updating one by one
    const s = getState();
    const missing = s.placements.map((p) => p.address).filter((a) => !top.some((t) => t.address === a));
    for (const a of missing.slice(0, 4)) {
      fetchDetail(a).then((d) => setState((st) => ({ tokens: { ...st.tokens, [a]: d }, details: { ...st.details, [a]: d } }))).catch(() => {});
    }
  } catch { /* keep the last numbers */ }
}

async function refreshDetails() {
  const s = getState();
  const list = s.placements.map((p) => p.address);
  const details = { ...s.details };
  await pool(list, 4, async (a) => {
    try { details[a] = await fetchDetail(a); } catch { /* keep */ }
  });
  setState({ details });
}

/** Live rank by market cap among everything we know (the 50 plus any that slipped). */
export function liveRank(s: State, a: string) {
  const i = s.order.indexOf(a);
  return i >= 0 ? i + 1 : null;
}
if (typeof window !== "undefined" && (import.meta.env.DEV || location.search.includes("film="))) (window as unknown as { __st: unknown }).__st = { getState, setState, useServedPlacements };
