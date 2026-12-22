// Montra Museum on the VPS (pm2 `montramuseum-img`, 127.0.0.1:8793):
// 1. /api/img: the logo proxy for hosts that block CORS.
// 2. snapshot.json every 10 min, so the doors open instantly.
// 3. The museum re-ranks itself every 30 min: collection.json says which token stands in which slot. A token that is
//    still on show keeps its slot; newcomers take the places of the tokens they overtook.
// 4. Wing indexes: every wing is a basket of its exhibits. The value of one share is worked every minute from live
//    prices and kept in SQLite, with every rebalance (a membership change at a re-rank) noted.
// 5. /api/idx/intel: what the basket advisor needs per token (history, wallet clusters from Montra Sky, rewards, routes).
// Run locally: MUSEUM_WEB=./public MUSEUM_DB=./idx.db node server/vps.mjs
import { createServer } from "node:http";
import { writeFileSync, renameSync, readFileSync, existsSync, mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { arrange, pickDaily, wingMembers, shareValue, equalUnits, weightsNow, museumValue, WINGS, INDEX_NAMES, INDEX_SYMBOLS, START_VALUE } from "./collection.mjs";

const PORT = +(process.env.PORT ?? 8793);
const WEB = process.env.MUSEUM_WEB ?? "/var/www/montramuseum";
const SNAP = `${WEB}/museum/snapshot.json`;
const COLL = `${WEB}/museum/collection.json`;
const DBF = process.env.MUSEUM_DB ?? "/opt/montramuseum/idx.db";
const BUBBLES = process.env.SKY_BUBBLES ?? "/opt/montrasky/cache/bubble";
const API = "https://api.montramarkets.xyz";
const RERANK_MS = 30 * 60e3;
const log = (...a) => console.log(new Date().toISOString(), ...a);
mkdirSync(`${WEB}/museum`, { recursive: true });

// ------------------------------------------------------------------------------------------------ http helpers
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(p, tries = 4) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(API + p, { signal: AbortSignal.timeout(20000) });
      if (r.status === 429) { await sleep(1000 * (+r.headers.get("retry-after") || 2)); continue; }
      if (r.ok) return await r.json();
    } catch {}
    await sleep(800 * (i + 1));
  }
  throw new Error("api " + p);
}
async function pool(items, n, f) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const x = items[i++]; await f(x); } }));
}
const writeJson = (file, obj) => { writeFileSync(file + ".tmp", JSON.stringify(obj)); renameSync(file + ".tmp", file); };

// ------------------------------------------------------------------------------------------------ storage
const db = new DatabaseSync(DBF);
db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS pts (w TEXT, t INTEGER, v REAL, PRIMARY KEY (w, t)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS rb (w TEXT, t INTEGER, units TEXT, added TEXT, removed TEXT, value REAL, PRIMARY KEY (w, t)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);`);
const kvGet = (k, d = null) => { const r = db.prepare("SELECT v FROM kv WHERE k=?").get(k); return r ? JSON.parse(r.v) : d; };
const kvSet = (k, v) => db.prepare("INSERT INTO kv (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(k, JSON.stringify(v));
const insPt = db.prepare("INSERT OR REPLACE INTO pts (w,t,v) VALUES (?,?,?)");
const insRb = db.prepare("INSERT OR REPLACE INTO rb (w,t,units,added,removed,value) VALUES (?,?,?,?,?,?)");

// ------------------------------------------------------------------------------------------------ live state
let snap = existsSync(SNAP) ? (() => { try { return JSON.parse(readFileSync(SNAP, "utf8")); } catch { return null; } })() : null;
let coll = existsSync(COLL) ? (() => { try { return JSON.parse(readFileSync(COLL, "utf8")); } catch { return null; } })() : null;
/** address -> { p: usd price, at, s: symbol, n: name, img, mc } for everything the museum knows */
const prices = new Map();
const priceOf = (a) => prices.get(a)?.p ?? 0;
function notePrices(list) {
  const at = Date.now();
  for (const t of list) if (t?.address && t.priceUsd > 0) prices.set(t.address, { p: t.priceUsd, at, s: t.symbol, n: t.name, img: t.imageUrl, mc: t.marketCapUsd, ch: t.change24hPct });
}
if (snap) notePrices(snap.tokens);
/** wing -> { units: {address: tokens per share}, since } */
let wings = kvGet("wings", {});
/** museum -> units of each wing index per museum share */
let museumUnits = kvGet("museum", null);

// ------------------------------------------------------------------------------------------------ 1. logo proxy
const imgCache = new Map();
async function img(req, res, url) {
  const u = url.searchParams.get("u") ?? "";
  let target;
  try { target = new URL(u); } catch { res.writeHead(400).end("bad url"); return; }
  if (!/^https?:$/.test(target.protocol)) { res.writeHead(400).end("bad url"); return; }
  const hit = imgCache.get(target.href);
  if (hit && Date.now() - hit.at < 86400e3) return sendImg(res, hit.type, hit.body);
  const r = await fetch(target, { headers: { accept: "image/*" }, signal: AbortSignal.timeout(15000) });
  const type = r.headers.get("content-type") ?? "";
  if (!r.ok || !type.startsWith("image/")) { res.writeHead(415).end("not an image"); return; }
  const body = Buffer.from(await r.arrayBuffer());
  if (body.length > 3e6) { res.writeHead(413).end("too big"); return; }
  if (imgCache.size > 400) imgCache.delete(imgCache.keys().next().value);
  imgCache.set(target.href, { at: Date.now(), type, body });
  sendImg(res, type, body);
}
function sendImg(res, type, body) {
  res.writeHead(200, { "content-type": type, "access-control-allow-origin": "*", "cache-control": "public, max-age=86400" }).end(body);
}

// ------------------------------------------------------------------------------------------------ 2. snapshot
async function snapshot() {
  try {
    const { tokens } = await get("/api/tokens?sort=mcap&limit=50");
    const stats = await get("/api/stats").catch(() => null);
    const details = {};
    await pool(tokens, 6, async (t) => { try { details[t.address] = await get(`/api/tokens/${t.address}`); } catch {} });
    // exhibits that slipped out of the top 50 since the last re-rank still need their details on the walls
    for (const p of coll?.placements ?? []) if (!details[p.address]) { try { details[p.address] = await get(`/api/tokens/${p.address}`); } catch {} }
    snap = { at: Date.now(), tokens, details, stats };
    notePrices(tokens);
    notePrices(Object.values(details));
    writeJson(SNAP, snap);
    log("snapshot", tokens.length, "tokens,", Object.keys(details).length, "details");
  } catch (e) { log("snapshot failed", e.message); }
}

// ------------------------------------------------------------------------------------------------ 3. re-rank
function rerank(force = false) {
  if (!snap?.tokens?.length) return;
  const now = Date.now();
  if (!force && coll && now - coll.at < RERANK_MS - 30e3) return;
  // hysteresis at the #50 line: a token on show keeps its place unless the newcomer that would replace it is worth at
  // least 20% more. Without it, two tokens of nearly equal size swap in and out at every re-rank.
  const top = [...snap.tokens];
  if (coll?.placements?.length) {
    const inTop = new Set(top.map((t) => t.address));
    const shownBefore = new Set(coll.placements.filter((p) => p.wing !== "daily").map((p) => p.address));
    const dropped = coll.placements.filter((p) => p.wing !== "daily" && !inTop.has(p.address)).map((p) => snap.details[p.address]).filter((t) => t && t.marketCapUsd > 0).sort((a, b) => b.marketCapUsd - a.marketCapUsd);
    for (const d of dropped) {
      // the weakest newcomer in the list
      let wi = -1;
      for (let i = top.length - 1; i >= 0; i--) if (!shownBefore.has(top[i].address)) { wi = i; break; }
      if (wi < 0) break;
      if (top[wi].marketCapUsd < d.marketCapUsd * 1.2) top.splice(wi, 1, d);
    }
    top.sort((a, b) => (b.marketCapUsd ?? 0) - (a.marketCapUsd ?? 0));
  }
  const placements = arrange(top, snap.details, pickDaily(top, now), coll?.placements);
  const key = (ps) => ps.filter((p) => p.wing !== "daily").map((p) => `${p.wing}:${p.slot}:${p.address}`).sort().join("|");
  const changed = !coll || key(coll.placements) !== key(placements);
  // what moved, for the visitor's toast and the chart notes
  const moves = [];
  if (coll) {
    const before = new Map(coll.placements.filter((p) => p.wing !== "daily").map((p) => [p.address, p]));
    const after = new Map(placements.filter((p) => p.wing !== "daily").map((p) => [p.address, p]));
    for (const [a, p] of after) { const b = before.get(a); if (!b) moves.push({ a, s: prices.get(a)?.s, to: p.wing, kind: "in" }); else if (b.wing !== p.wing) moves.push({ a, s: prices.get(a)?.s, from: b.wing, to: p.wing, kind: "move" }); }
    for (const [a, b] of before) if (!after.has(a)) moves.push({ a, s: prices.get(a)?.s, from: b.wing, kind: "out" });
  }
  coll = {
    version: changed ? (coll?.version ?? 0) + 1 : coll.version,
    at: now,
    next: now + RERANK_MS,
    every: RERANK_MS,
    placements,
    moves: changed ? moves : coll?.moves ?? [],
    movedAt: changed ? now : coll?.movedAt ?? now,
  };
  writeJson(COLL, coll);
  if (changed) log("rerank v" + coll.version, moves.map((m) => `${m.s}:${m.kind}${m.to ? "→" + m.to : ""}`).join(" "));
  rebalance(now);
}

// ------------------------------------------------------------------------------------------------ 4. wing indexes
function rebalance(now) {
  const members = wingMembers(coll.placements.filter((p) => p.wing !== "daily"), priceOf);
  const values = {};
  for (const w of WINGS) {
    const cur = wings[w];
    const want = members[w].slice().sort();
    if (!want.length) continue;
    const have = cur ? Object.keys(cur.units).sort() : [];
    if (cur && have.join() === want.join()) { values[w] = shareValue(cur.units, priceOf); continue; }
    const value = cur ? shareValue(cur.units, priceOf) || START_VALUE : START_VALUE;
    const units = equalUnits(want, value, priceOf);
    // the first basket is the index's birth, not a rebalance: nothing came in or went out
    const added = cur ? want.filter((a) => !have.includes(a)) : [], removed = have.filter((a) => !want.includes(a));
    wings[w] = { units, since: now };
    // keep the names with the rebalance: a token that left is no longer priced, so its symbol would be lost
    const named = (list) => list.map((a) => ({ a, s: prices.get(a)?.s ?? snap?.details?.[a]?.symbol ?? a.slice(0, 6) }));
    insRb.run(w, now, JSON.stringify(units), JSON.stringify(named(added)), JSON.stringify(named(removed)), value);
    values[w] = value;
    if (cur) log("rebalance", w, "+" + added.map((a) => prices.get(a)?.s).join(","), "-" + removed.map((a) => prices.get(a)?.s).join(","), value.toFixed(4));
  }
  if (!museumUnits && Object.keys(values).length === WINGS.length) {
    museumUnits = {};
    for (const w of WINGS) museumUnits[w] = START_VALUE / WINGS.length / values[w];
    kvSet("museum", museumUnits);
  }
  kvSet("wings", wings);
}

let lastTick = 0;
async function tick() {
  try {
    const { tokens } = await get("/api/tokens?sort=mcap&limit=50", 2);
    notePrices(tokens);
    // members that slipped out of the top 50: their price from their own page (at most every 5 min)
    const inTop = new Set(tokens.map((t) => t.address));
    const stale = Object.values(wings).flatMap((x) => Object.keys(x.units)).filter((a) => !inTop.has(a) && Date.now() - (prices.get(a)?.at ?? 0) > 300e3);
    await pool([...new Set(stale)], 3, async (a) => { try { notePrices([await get(`/api/tokens/${a}`, 2)]); } catch {} });
    record(Date.now());
  } catch (e) { log("tick failed", e.message); }
}
function record(t) {
  const values = {};
  for (const [w, x] of Object.entries(wings)) { const v = shareValue(x.units, priceOf); if (v > 0) { values[w] = v; insPt.run(w, t, v); } }
  if (museumUnits) { const v = museumValue(museumUnits, values); if (v > 0) { values.museum = v; insPt.run("museum", t, v); } }
  lastTick = t;
  return values;
}

/** First run: 30 days of hourly history from candles, with today's members (marked as backfilled on the chart). */
async function backfill() {
  if (kvGet("backfilled")) return;
  const all = [...new Set(Object.values(wings).flatMap((x) => Object.keys(x.units)))];
  const hours = 24 * 30;
  const end = Math.floor(Date.now() / 3600e3) * 3600e3;
  const start = end - hours * 3600e3;
  const series = new Map(); // address -> Float64Array of usd closes per hour (forward-filled)
  await pool(all, 3, async (a) => {
    try {
      const { candles } = await get(`/api/tokens/${a}/candles?interval=1h&limit=${hours + 48}`);
      const arr = new Float64Array(hours + 1).fill(NaN);
      for (const c of candles ?? []) { const i = Math.round((c.t - start) / 3600e3); const px = Number(c.close) * (c.quoteUsd ?? 0); if (i >= 0 && i <= hours && px > 0) arr[i] = px; }
      let last = NaN; let first = -1;
      for (let i = 0; i <= hours; i++) { if (arr[i] > 0) { last = arr[i]; if (first < 0) first = i; } else arr[i] = last; }
      series.set(a, arr);
    } catch {}
  });
  // value one share of each wing backwards from the price path of today's units, scaled to meet today's value
  const firstLive = db.prepare("SELECT MIN(t) t FROM pts").get()?.t ?? Date.now();
  db.exec("BEGIN");
  for (const [w, x] of Object.entries(wings)) {
    const nowV = shareValue(x.units, priceOf);
    for (let i = 0; i <= hours; i++) {
      let v = 0, ok = true;
      for (const [a, u] of Object.entries(x.units)) {
        const s = series.get(a); const p = s?.[i];
        if (!(p > 0)) { const cur = priceOf(a); if (!cur) { ok = false; break; } v += u * cur; continue; } // not trading yet: flat at today's price
        v += u * p;
      }
      const t = start + i * 3600e3;
      if (ok && v > 0 && t < firstLive) insPt.run(w, t, v);
    }
    void nowV;
  }
  if (museumUnits) {
    for (let i = 0; i <= hours; i++) {
      const t = start + i * 3600e3;
      if (t >= firstLive) break;
      const vals = {};
      for (const w of Object.keys(wings)) { const r = db.prepare("SELECT v FROM pts WHERE w=? AND t=?").get(w, t); if (r) vals[w] = r.v; }
      if (Object.keys(vals).length === WINGS.length) insPt.run("museum", t, museumValue(museumUnits, vals));
    }
  }
  db.exec("COMMIT");
  kvSet("backfilled", { at: Date.now(), until: firstLive, from: start });
  log("backfilled", hours, "hours for", Object.keys(wings).length, "wings");
}

// ------------------------------------------------------------------------------------------------ reads
function seriesOf(w, range) {
  const span = { "1d": 86400e3, "7d": 7 * 86400e3, "30d": 30 * 86400e3 }[range] ?? 86400e3;
  const step = { "1d": 5 * 60e3, "7d": 3600e3, "30d": 4 * 3600e3 }[range] ?? 5 * 60e3;
  const from = Date.now() - span;
  const rows = db.prepare("SELECT t, v FROM pts WHERE w=? AND t>=? ORDER BY t").all(w, from);
  const out = []; let bucket = -1;
  for (const r of rows) { const b = Math.floor(r.t / step); if (b !== bucket) { out.push([r.t, +r.v.toPrecision(8)]); bucket = b; } else out[out.length - 1] = [r.t, +r.v.toPrecision(8)]; }
  const rbs = w === "museum" ? [] : db.prepare("SELECT t, added, removed, value FROM rb WHERE w=? AND t>=? ORDER BY t").all(w, from).map((r) => ({
    t: r.t, value: r.value,
    added: JSON.parse(r.added).map((x) => (typeof x === "string" ? { a: x, s: prices.get(x)?.s ?? snap?.details?.[x]?.symbol ?? x.slice(0, 6) } : x)),
    removed: JSON.parse(r.removed).map((x) => (typeof x === "string" ? { a: x, s: prices.get(x)?.s ?? snap?.details?.[x]?.symbol ?? x.slice(0, 6) } : x)),
  })).filter((r) => r.added.length + r.removed.length > 0 || r.t > from);
  return { w, range, pts: out, rebalances: rbs, backfill: kvGet("backfilled") };
}
function valueAt(w, t) {
  const r = db.prepare("SELECT v FROM pts WHERE w=? AND t<=? ORDER BY t DESC LIMIT 1").get(w, t) ?? db.prepare("SELECT v FROM pts WHERE w=? ORDER BY t LIMIT 1").get(w);
  return r?.v ?? null;
}
function now() {
  const values = {};
  for (const [w, x] of Object.entries(wings)) values[w] = shareValue(x.units, priceOf);
  const out = { at: lastTick || Date.now(), version: coll?.version ?? 0, next: coll?.next ?? null, every: RERANK_MS, indexes: {} };
  const t = Date.now();
  const spark = db.prepare("SELECT t, v FROM pts WHERE w=? AND t>=? ORDER BY t");
  const mk = (w, v, members) => {
    const d1 = valueAt(w, t - 86400e3), d7 = valueAt(w, t - 7 * 86400e3);
    const rows = spark.all(w, t - 86400e3); const sp = []; let b = -1;
    for (const r of rows) { const k = Math.floor(r.t / 1800e3); if (k !== b) { sp.push(+r.v.toPrecision(6)); b = k; } else sp[sp.length - 1] = +r.v.toPrecision(6); }
    return { w, name: INDEX_NAMES[w], symbol: INDEX_SYMBOLS[w], v, ch24: d1 ? (v / d1 - 1) * 100 : null, ch7d: d7 ? (v / d7 - 1) * 100 : null, spark: sp, members };
  };
  for (const [w, x] of Object.entries(wings)) {
    const wt = weightsNow(x.units, priceOf);
    out.indexes[w] = { ...mk(w, values[w], Object.entries(x.units).map(([a, u]) => ({ a, s: prices.get(a)?.s, n: prices.get(a)?.n, img: prices.get(a)?.img, units: u, w: wt[a], p: priceOf(a), ch: prices.get(a)?.ch }))), since: x.since };
  }
  if (museumUnits) {
    const v = museumValue(museumUnits, values);
    out.indexes.museum = mk("museum", v, Object.entries(museumUnits).map(([w, u]) => ({ a: w, s: INDEX_SYMBOLS[w], n: INDEX_NAMES[w], units: u, w: (u * values[w]) / v, p: values[w] })));
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ 5. intel for the advisor
let intel = kvGet("intel", null);
const assetInfo = new Map(); // address -> { route, rewardAsset, decimals, blocked, launch }
async function buildIntel() {
  try {
    const hype = (await get("/api/composites/assets?limit=3").catch(() => null))?.assets?.find((y) => y.kind === "wrapped")?.usd ?? 66;
    const list = [...new Set([...(snap?.tokens ?? []).map((t) => t.address), ...(coll?.placements ?? []).map((p) => p.address)])];
    const det = { ...(snap?.details ?? {}) };
    const out = {};
    const end = Math.floor(Date.now() / 3600e3) * 3600e3;
    // same-symbol tokens elsewhere on Montra: copycats
    const bySym = new Map();
    try {
      const all = await get("/api/tokens?sort=mcap&limit=200");
      for (const t of all.tokens ?? []) { const k = t.symbol.toLowerCase(); if (!bySym.has(k)) bySym.set(k, []); bySym.get(k).push(t); }
    } catch {}
    await pool(list, 3, async (a) => {
      const t = det[a] ?? (await get(`/api/tokens/${a}`).catch(() => null));
      if (!t) return;
      const x = { a, s: t.symbol, n: t.name, img: t.imageUrl, mc: t.marketCapUsd, v24: t.volume24hUsd, holders: t.holders, launchedAt: t.launchedAt, rk: t.recipientKind, quote: t.quote?.symbol, quoteAddr: t.quote?.address };
      // routes and reward assets as the composites indexer sees them
      try {
        const r = await get(`/api/composites/assets?search=${a}&limit=5`);
        const hit = r.assets?.find((y) => y.address === a);
        if (hit) { x.decimals = hit.decimals; x.route = hit.route?.hops ?? null; x.rewardAsset = hit.rewardAsset; x.blocked = hit.blocked; x.launch = hit.launch; assetInfo.set(a, hit); }
      } catch {}
      // depth: money it takes to move the launch pool 2%, from its live liquidity
      try {
        const L = Number(t.live?.activeLiquidity ?? 0), sq = Number(t.live?.sqrtPriceX96 ?? 0) / 2 ** 96;
        if (L > 0 && sq > 0 && t.quote?.usd) {
          const quoteIs0 = t.pool?.quoteIsCurrency0;
          const d = quoteIs0 ? L * (1 / sq) * (1 - 1 / Math.sqrt(1.02)) : L * sq * (Math.sqrt(1.02) - 1);
          x.depth2 = (d / 10 ** (t.quote.decimals ?? 18)) * t.quote.usd;
        }
      } catch {}
      // holder rewards now: the creator-fee share of the last 24 h's volume that goes to holders (all of it for
      // "holders", the token's own share for a splitter). What a composite holding it would collect, at that pace.
      try {
        const fee = Number(t.live?.creatorFee ?? t.config?.creatorFeePips ?? 0);
        let share = t.recipientKind === "holders" ? 1 : 0;
        if (t.recipientKind === "splitter" && t.splitter?.recipients) {
          const i = t.splitter.recipients.findIndex((r) => r.toLowerCase() === a);
          if (i >= 0) share = (t.splitter.shares?.[i] ?? 0) / 10000;
        }
        if (fee > 0 && share > 0) x.rewardsUsdDay = (t.volume24hUsd ?? 0) * (fee / 1e6) * share;
        x.lastPayout = t.rewards?.lastDistributionAt ?? null;
      } catch {}
      // copycats: another token with the same ticker that is bigger
      const twins = (bySym.get(t.symbol.toLowerCase()) ?? []).filter((y) => y.address !== a);
      const bigger = twins.find((y) => y.marketCapUsd > t.marketCapUsd);
      if (bigger) x.copycatOf = { a: bigger.address, mc: bigger.marketCapUsd };
      else if (twins.length) x.twins = twins.length;
      // wallet clusters from Montra Sky's bubble maps (holders linked by transfers)
      try {
        const b = JSON.parse(readFileSync(`${BUBBLES}/${a}.json`, "utf8"));
        const linked = (b.clusters ?? []).reduce((s, c) => s + (c.pct ?? 0), 0);
        x.cluster = { linkedPct: +linked.toFixed(2), biggest: +Math.max(0, ...(b.clusters ?? []).map((c) => c.pct ?? 0)).toFixed(2), groups: b.clusters?.length ?? 0, top10: b.top10Pct, creator: b.creatorPct, inPool: b.inPoolPct, at: b.progress?.at ?? null };
      } catch {}
      // price history in USD: hourly for 7 days, daily since launch
      try {
        const [h, d] = await Promise.all([get(`/api/tokens/${a}/candles?interval=1h&limit=190`), get(`/api/tokens/${a}/candles?interval=1d&limit=120`)]);
        const hs = new Array(169).fill(null); const start = end - 168 * 3600e3;
        for (const c of h.candles ?? []) { const i = Math.round((c.t - start) / 3600e3); const px = Number(c.close) * (c.quoteUsd ?? 0); if (i >= 0 && i <= 168 && px > 0) hs[i] = +px.toPrecision(6); }
        let last = null; for (let i = 0; i < hs.length; i++) { if (hs[i] != null) last = hs[i]; else hs[i] = last; }
        x.h = hs;
        x.d = (d.candles ?? []).map((c) => [Math.floor(c.t / 86400e3), +(Number(c.close) * (c.quoteUsd ?? 0)).toPrecision(6)]).filter((y) => y[1] > 0);
      } catch {}
      out[a] = x;
    });
    intel = { at: Date.now(), hourEnd: end, tokens: out };
    kvSet("intel", intel);
    log("intel", Object.keys(out).length, "tokens");
  } catch (e) { log("intel failed", e.message); }
}

// ------------------------------------------------------------------------------------------------ server
const J = (res, code, obj, maxAge = 15) => res.writeHead(code, { "content-type": "application/json", "access-control-allow-origin": "*", "cache-control": `public, max-age=${maxAge}` }).end(JSON.stringify(obj));
createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://x");
    const p = url.pathname;
    if (p === "/api/img" || p === "/api/img/") return await img(req, res, url);
    if (p === "/api/idx/now") return J(res, 200, now(), 15);
    if (p === "/api/idx/series") { const w = url.searchParams.get("w") ?? "museum"; if (w !== "museum" && !WINGS.includes(w)) return J(res, 400, { error: "unknown wing" }); return J(res, 200, seriesOf(w, url.searchParams.get("r") ?? "1d"), 30); }
    if (p === "/api/idx/collection") return J(res, coll ? 200 : 503, coll ?? { error: "not ready" }, 30);
    if (p === "/api/idx/intel") return J(res, intel ? 200 : 503, intel ?? { error: "not ready" }, 300);
    res.writeHead(404).end("not found");
  } catch (e) { if (!res.headersSent) res.writeHead(502).end("failed"); log("req failed", e.message); }
}).listen(PORT, "127.0.0.1", () => log("montramuseum server on", PORT));

// ------------------------------------------------------------------------------------------------ schedule
(async () => {
  await snapshot();
  rerank(!coll);
  record(Date.now());
  await backfill().catch((e) => log("backfill failed", e.message));
  buildIntel();
  setInterval(snapshot, 10 * 60e3);
  setInterval(() => rerank(), 60e3);       // re-ranks when 30 min have passed since the last one
  setInterval(tick, 60e3);
  setInterval(buildIntel, 60 * 60e3);
  // keep a year of 1-minute points at most per wing: thin anything older than 7 days to one point per hour
  setInterval(() => { const cut = Date.now() - 7 * 86400e3; db.prepare("DELETE FROM pts WHERE t < ? AND (t % 3600000) > 60000").run(cut); }, 6 * 3600e3);
})();
