// Writes public/museum/snapshot.json: the top 50 with full details, so the doors open instantly even when the
// API is slow. The page still goes live on its own right after. Run before every deploy: node scripts/snapshot.mjs
import { writeFileSync } from "node:fs";
const API = "https://api.montramarkets.xyz";
const get = async (p) => { for (let i = 0; i < 4; i++) { try { const r = await fetch(API + p); if (r.ok) return r.json(); } catch {} await new Promise((r) => setTimeout(r, 800)); } throw new Error(p); };
const { tokens } = await get("/api/tokens?sort=mcap&limit=50");
const stats = await get("/api/stats").catch(() => null);
const details = {};
let i = 0;
await Promise.all(Array.from({ length: 8 }, async () => { while (i < tokens.length) { const t = tokens[i++]; try { details[t.address] = await get(`/api/tokens/${t.address}`); } catch {} } }));
writeFileSync(new URL("../public/museum/snapshot.json", import.meta.url), JSON.stringify({ at: Date.now(), tokens, details, stats }));
console.log("snapshot", tokens.length, "tokens,", Object.keys(details).length, "details");
