// Wing indexes in the browser. The VPS keeps the history and re-ranks the museum; between its ticks every wing's value
// is worked again here from the live token prices (every 15 s), so the boards and the charts never sit still.
import { getState, setState } from "../store";
import { shareValue } from "../../server/collection.mjs";
import type { Placement } from "../data";

/** Where the museum's own API lives: same host on montramuseum.fun, the public site from anywhere else. */
export const IDX = (() => {
  const env = import.meta.env.VITE_IDX as string | undefined;
  if (env) return env;
  if (typeof location !== "undefined" && (location.hostname === "montramuseum.fun" || location.hostname === "www.montramuseum.fun")) return "";
  if (typeof location !== "undefined" && location.search.includes("film=")) return "https://montramuseum.fun";
  if (typeof location !== "undefined" && /^(localhost|127\.)/.test(location.hostname)) return "http://127.0.0.1:8799";
  return "https://montramuseum.fun";
})();

export type Member = { a: string; s?: string; n?: string; img?: string; units: number; w: number; p: number; ch?: number };
export type IndexNow = { w: string; name: string; symbol: string; v: number; ch24: number | null; ch7d: number | null; spark: number[]; members: Member[]; since?: number };
export type IdxNow = { at: number; version: number; next: number | null; every: number; indexes: Record<string, IndexNow> };
export type Series = { w: string; range: string; pts: [number, number][]; rebalances: { t: number; value: number; added: { a: string; s: string }[]; removed: { a: string; s: string }[] }[]; backfill: { until: number; from: number } | null };
export type Collection = { version: number; at: number; next: number; every: number; placements: Placement[]; moves: { a: string; s?: string; from?: string; to?: string; kind: "in" | "out" | "move" }[]; movedAt: number };

export const INDEX_ORDER = ["museum", "vault", "east", "west", "ne", "nw", "rotunda"];

async function j<T>(path: string): Promise<T> {
  const r = await fetch(IDX + path, { cache: "no-store" });
  if (!r.ok) throw new Error(r.status + " " + path);
  return r.json() as Promise<T>;
}
export const fetchNow = () => j<IdxNow>("/api/idx/now");
export const fetchSeries = (w: string, r: string) => j<Series>(`/api/idx/series?w=${w}&r=${r}`);
export const fetchCollection = () => j<Collection>("/api/idx/collection");

/** Live value of one index from the browser's own prices (falls back to the server's figure per member). */
export function liveValue(ix: IndexNow, all: Record<string, IndexNow>): number {
  const s = getState();
  if (ix.w === "museum") {
    const vals: Record<string, number> = {};
    for (const m of ix.members) vals[m.a] = all[m.a] ? liveValue(all[m.a], all) : m.p;
    let v = 0;
    for (const m of ix.members) v += m.units * vals[m.a];
    return v || ix.v;
  }
  const units: Record<string, number> = {};
  for (const m of ix.members) units[m.a] = m.units;
  const v = shareValue(units, (a: string) => s.tokens[a]?.priceUsd || ix.members.find((m) => m.a === a)?.p || 0);
  return v || ix.v;
}

let started = false;
export function startIndexes() {
  if (started) return;
  started = true;
  const load = () => fetchNow().then((idx) => setState({ idx, idxAt: Date.now() })).catch(() => {});
  load();
  setInterval(load, 30000);
}

/** The museum re-ranks itself on the VPS every 30 minutes; the visitor's museum follows without a reload. */
export function startCollection(onChange: (c: Collection, first: boolean) => void) {
  let version = -1;
  const poll = () => fetchCollection().then((c) => {
    if (!c?.placements?.length || c.version === version) return;
    const first = version < 0;
    version = c.version;
    onChange(c, first);
  }).catch(() => {});
  poll();
  setInterval(poll, 120000);
  return poll;
}
