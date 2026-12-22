// Read-only: builds and simulates the one-signature launch and a buy against the live chain. Sends nothing.
import { createPublicClient, http, formatEther, parseEther } from "viem";
import * as T from "../src/chain/onetap.ts";
import * as R from "../src/chain/trade.ts";
import * as S from "../src/chain/seed.ts";

const pub = createPublicClient({ transport: http("https://rpc.montramarkets.xyz") });
const get = (p) => fetch("https://api.montramarkets.xyz" + p).then((r) => r.json());

// any funded wallet will do as the simulated sender: nothing is signed or sent
let who = null;
for (const c of (await get("/api/composites?limit=20")).composites) {
  const balance = await pub.getBalance({ address: c.creator });
  const code = await pub.getCode({ address: c.creator });
  if (balance > parseEther("1") && !code) { who = c.creator; break; }
}
if (!who) throw new Error("no funded wallet found to simulate as");

const BLOB = "0x547a2a9c5af6e4372ead794e80eaf3f42dbbaaac";
const pick = [["BLOB", BLOB, 5], ["LEASH", "0x0d442948a8748f0296af853c85ec054d875c010f", 5], ["KNTQ", "0xe45a355d9e9cad2ad85f2d03e3ee3102a036acf0", 0], ["WHYPE", S.WHYPE.toLowerCase(), 0]];
const legs = [];
for (const [s, a, usd] of pick) {
  const as = s === "WHYPE" ? null : (await get(`/api/composites/assets?search=${a}&limit=3`)).assets.find((x) => x.address === a);
  const px = usd ? (await get(`/api/tokens/${a}`)).priceUsd : 0;
  legs.push({ s, address: a, units: usd ? BigInt(Math.round((usd / px) * 1e6)) * 10n ** 12n : 1000000n, hops: as?.route?.hops ?? null, usd, claim: !!as?.rewardAsset && usd > 0 });
}
legs.sort((a, b) => (BigInt(a.address) < BigInt(b.address) ? -1 : 1));
let mask = 0n;
legs.forEach((l, i) => { if (l.claim) mask |= 1n << BigInt(i); });
const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);

const plan = await T.planTap(pub, legs);
const tx = await T.buildTap(pub, who, { name: "Dry run", symbol: "DRY", claimMask: mask }, plan.legs, plan.value, deadline);
const gas = await pub.estimateGas({ account: who, to: tx.to, data: tx.data, value: tx.value });
console.log("live launch simulates OK:", formatEther(plan.cost), "HYPE, gas", gas);

const hops = legs.find((l) => l.s === "BLOB").hops;
const quoted = await R.quoteBuy(pub, hops, parseEther("0.1"));
const buy = R.buyCall(BLOB, hops, parseEther("0.1"), R.floorOf(quoted, 100), deadline);
await pub.call({ account: who, to: buy.to, data: buy.data, value: buy.value });
console.log("live buy simulates OK:", formatEther(quoted), "BLOB for 0.1 HYPE");
