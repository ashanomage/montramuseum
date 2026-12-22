// Re-rank and index rebalance, tested against the real top 50: simulate a newcomer overtaking the last token and two
// Vault tokens swapping ranks, then check what the museum moves and that a wing index's value carries on unbroken.
// node scripts/rerank-test.mjs
import { arrange, pickDaily, wingMembers, shareValue, equalUnits } from "../server/collection.mjs";
const API = "https://api.montramarkets.xyz";
const get = (p) => fetch(API + p).then((r) => r.json());
const { tokens } = await get("/api/tokens?sort=mcap&limit=50");
const details = {};
await Promise.all(tokens.map(async (t) => { try { details[t.address] = await get(`/api/tokens/${t.address}`); } catch {} }));
const before = arrange(tokens, details, pickDaily(tokens));

// the change: token #50 drops out, a newcomer (a meme) arrives at #30, and #3 / #4 swap places
const newcomer = { ...tokens[49], address: "0x000000000000000000000000000000000000c0de", symbol: "NEWCAT", name: "New Cat", priceUsd: 0.001, marketCapUsd: tokens[29].marketCapUsd * 1.01 };
details[newcomer.address] = { description: "a cat meme" };
const after = tokens.slice(0, 49);
[after[2], after[3]] = [after[3], after[2]];
after.splice(29, 0, newcomer);
const placed = arrange(after, details, pickDaily(after), before);

const key = (p) => `${p.wing}:${p.slot}`;
const bmap = new Map(before.map((p) => [p.address, p])), amap = new Map(placed.map((p) => [p.address, p]));
let stayed = 0, moved = [];
for (const [a, p] of amap) { const b = bmap.get(a); if (!b) continue; if (key(b) === key(p)) stayed++; else moved.push(`${tokens.find((t) => t.address === a)?.symbol}: ${key(b)} -> ${key(p)}`); }
const gone = before.filter((p) => !amap.has(p.address)).map((p) => `${tokens.find((t) => t.address === p.address)?.symbol} left ${key(p)}`);
const came = placed.filter((p) => !bmap.has(p.address)).map((p) => `${p.address === newcomer.address ? "NEWCAT" : p.address} took ${key(p)}`);
console.log(`exhibits that kept their slot: ${stayed}/${placed.length - 1}`);
console.log("moved:", moved.join(" | ") || "none");
console.log("left:", gone.join(" | "));
console.log("arrived:", came.join(" | "));
const leftSlot = before.find((p) => p.address === tokens[49].address);
const newSlot = placed.find((p) => p.address === newcomer.address);
console.log(newSlot.wing === leftSlot.wing && newSlot.slot === leftSlot.slot ? "OK newcomer took the slot of the token it pushed out" : `NOTE newcomer went to ${key(newSlot)} (its own wing by description), the freed slot was ${key(leftSlot)}`);

// index continuity: a wing's share is worth the same the moment before and after its rebalance
const price = (a) => (a === newcomer.address ? newcomer.priceUsd : tokens.find((t) => t.address === a)?.priceUsd ?? 0);
const w = newSlot.wing;
const m0 = wingMembers(before.filter((p) => p.wing !== "daily"), price)[w];
const units0 = equalUnits(m0, 100, price);
const v0 = shareValue(units0, price);
const m1 = wingMembers(placed.filter((p) => p.wing !== "daily"), price)[w];
const units1 = equalUnits(m1, v0, price);
const v1 = shareValue(units1, price);
console.log(`${w} index: before ${v0.toFixed(6)}, after rebalance ${v1.toFixed(6)} -> ${Math.abs(v0 - v1) < 1e-9 ? "OK unbroken" : "BROKEN"}`);
console.log(`members ${m0.length} -> ${m1.length}, each now ${(100 / m1.length).toFixed(1)}% of the value`);
