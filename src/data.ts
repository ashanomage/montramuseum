// Live data for the museum, straight from the Montra API (CORS is open, so the visitor's browser reads it directly).
// The collection is fixed when the visitor arrives (so exhibits never swap places mid-visit); every number on them is live.

export const API = "https://api.montramarkets.xyz";
export const SITE = "https://montramarkets.xyz";

export type Token = {
  address: string;
  name: string;
  symbol: string;
  imageUrl?: string;
  creator?: string;
  quote: { symbol: string; usd?: number; decimals?: number };
  supply: string;
  burned: string;
  priceUsd: number;
  marketCapUsd: number;
  volume24hUsd: number;
  change24hPct: number;
  holders: number;
  swaps: number;
  launchedAt: number;
  lastTradeAt?: number;
  totalFeePips?: number;
  recipientKind?: string;
  graduation?: { stage: string; graduatedAt: number | null };
  lpLine?: { active: boolean; activeAt: number | null };
  montra?: string | null;
  trend?: number;
  traders1h?: number;
  volume1hUsd?: number;
};

export type Detail = Token & {
  description?: string;
  metadata?: { twitter?: string; telegram?: string; website?: string; description?: string };
  launchBlock?: number;
  launchTx?: string;
  stats?: { swaps: number; buys: number; sells: number; creatorFees?: string; burnedTokens?: string; hookFees?: string; protocolFees?: string; firstTradeAt?: number };
  pool?: { totalFeePips?: number; protocolFeePips?: number; lpFeePips?: number; feeFixed?: boolean; feeLocked?: boolean; graduatedBlock?: number };
  rewards?: { received?: string; claimed?: string; distributions?: number };
};

export type Wing = "rotunda" | "vault" | "east" | "west" | "ne" | "nw" | "daily";
export const WING_NAMES: Record<string, string> = {
  rotunda: "The Rotunda",
  vault: "The Vault",
  east: "The Trading Floor",
  west: "The AI Wing",
  ne: "The Meme Wing",
  nw: "The Builders’ Hall",
  daily: "Exhibit of the Day",
  vestibule: "A Timeline",
  hall: "The Vault",
};

export type Stats = { tokensLaunched: number; launched24h: number; holders: number; volumeUsd: number; volume24hUsd: number; feesUsd: number; swaps: number };

async function get<T>(path: string, tries = 3): Promise<T> {
  let err: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(API + path, { cache: "no-store" });
      if (!r.ok) throw new Error(r.status + " " + path);
      return (await r.json()) as T;
    } catch (e) {
      err = e;
      await new Promise((res) => setTimeout(res, 400 * (i + 1)));
    }
  }
  throw err;
}

export const fetchTop = () => {
  refreshBuyback();
  return get<{ tokens: Token[] }>("/api/tokens?sort=mcap&limit=50").then((r) => r.tokens);
};

// MONTRA's raw `burned` includes the 3B burned at launch. The museum shows what Montra's own site shows:
// MONTRA bought back and burned (automatic buybacks + treasury buys), live from /api/buyback.
const MONTRA = "0x063f7cc5339f92a5fd7baf3d22233044fda1f327";
const LAUNCH_BURN = 3_000_000_000n * 10n ** 18n;
let montraBuyback: bigint | null = null;
type Buyback = { totals?: { bought?: string }; treasury?: { burned?: string } };
function refreshBuyback() {
  get<Buyback>("/api/buyback", 1)
    .then((b) => { const v = big(b.totals?.bought) + big(b.treasury?.burned); if (v > 0n) montraBuyback = v; })
    .catch(() => {});
}
/** Burned tokens as the museum shows them (raw base units). */
export const shownBurned = (t: Pick<Token, "burned"> & { address?: string }): string => {
  if (t.address?.toLowerCase() !== MONTRA) return t.burned;
  if (montraBuyback !== null) return montraBuyback.toString();
  const rest = big(t.burned) - LAUNCH_BURN;
  return (rest > 0n ? rest : 0n).toString();
};
export const fetchDetail = (a: string) => get<Detail>(`/api/tokens/${a}`);
export const fetchStats = () => get<Stats>("/api/stats");
export const fetchTrending = () => get<{ tokens: Token[] }>("/api/tokens?sort=trending&limit=10").then((r) => r.tokens);

export type Candle = { t: number; open: string; high: string; low: string; close: string; quoteUsd?: number; trades?: number };
export const fetchCandles = (a: string, interval: "1h" | "4h" | "1d", limit: number) =>
  get<{ candles: Candle[] }>(`/api/tokens/${a}/candles?interval=${interval}&limit=${limit}`).then((r) => r.candles ?? []);

// ------------------------------------------------------------------------------------------------ number helpers
export const big = (s?: string) => {
  try { return BigInt(s ?? "0"); } catch { return 0n; }
};
export const burnedPct = (t: Pick<Token, "burned" | "supply"> & { address?: string }) => {
  const sup = big(t.supply);
  if (sup === 0n) return 0;
  return Number((big(shownBurned(t)) * 1000000n) / sup) / 10000;
};
export const circSupply = (t: Pick<Token, "burned" | "supply">) => Number(big(t.supply) - big(t.burned)) / 1e18;
export const tokenAmt = (s?: string, dec = 18) => Number(big(s)) / 10 ** dec;

export const usd = (n: number | null | undefined, dp?: number) => {
  if (n == null || !Number.isFinite(n)) return "—";
  if (!isFinite(n)) return "$0";
  const a = Math.abs(n);
  if (dp === undefined) dp = a >= 1000 ? 0 : a >= 1 ? 2 : 4;
  if (a > 0 && a < 0.0001) return "$" + n.toPrecision(3);
  return "$" + n.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
};
export const usdShort = (n: number | null | undefined) => {
  if (n == null || !Number.isFinite(n)) return "—";
  const a = Math.abs(n);
  if (a >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
  if (a >= 1e6) return "$" + (n / 1e6).toFixed(2) + "M";
  if (a >= 1e3) return "$" + (n / 1e3).toFixed(1) + "K";
  return usd(n);
};
export const int = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? "—" : Math.round(n).toLocaleString("en-US"));
export const pct = (n: number | null | undefined, dp = 2) => (n == null || !Number.isFinite(n) ? "—" : (n > 0 ? "+" : "") + n.toFixed(dp) + "%");
export const date = (ms?: number | null) =>
  ms ? new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—";
export const ago = (ms?: number | null) => {
  if (!ms) return "—";
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 90) return Math.round(s) + " s ago";
  if (s < 5400) return Math.round(s / 60) + " min ago";
  if (s < 129600) return Math.round(s / 3600) + " h ago";
  return Math.round(s / 86400) + " days ago";
};
export const short = (a?: string) => (a ? a.slice(0, 6) + "…" + a.slice(-4) : "");
export const handle = (url?: string) => {
  if (!url) return null;
  const m = url.match(/(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})(?:[/?#]|$)/);
  return m && !["i", "intent", "home", "search"].includes(m[1]) ? "@" + m[1] : null;
};
export const tradeUrl = (a: string) => `${SITE}/token/${a}`;

// ------------------------------------------------------------------------------------------------ the collection
// One implementation for the browser and the VPS (which re-ranks the museum every 30 minutes).
export { classify, arrange, pickDaily } from "../server/collection.mjs";
export type Placement = { address: string; wing: Wing; slot: number; rank: number };

/** A short history, written from the token's own on-chain record. */
export function storyOf(t: Token, d?: Detail): string[] {
  const out: string[] = [];
  if (t.launchedAt) out.push(`Launched ${date(t.launchedAt)}${d?.launchBlock ? `, at block ${int(d.launchBlock)}` : ""}, paired with ${t.quote.symbol}.`);
  if (t.graduation?.graduatedAt && t.launchedAt) {
    const s = (t.graduation.graduatedAt - t.launchedAt) / 1000;
    out.push(s < 5 ? "Graduated in the launch block itself." : `Graduated ${s < 3600 ? Math.round(s / 60) + " minutes" : Math.round(s / 3600) + " hours"} after launch.`);
  }
  if (t.lpLine?.activeAt && t.launchedAt) {
    const h = (t.lpLine.activeAt - t.launchedAt) / 3600000;
    out.push(`Crossed the LP line ${h < 1 ? "within the hour" : h < 48 ? Math.round(h) + " hours in" : Math.round(h / 24) + " days in"}.`);
  }
  if (d?.stats) out.push(`${int(d.stats.buys)} buys and ${int(d.stats.sells)} sells since.`);
  return out;
}
