// Fork test: one transaction, HYPE in, composite out. anvil --fork-url https://rpc.montramarkets.xyz --port 8548 --chain-id 99901 --hardfork prague
import { createPublicClient, createWalletClient, http, parseEther, formatEther, parseEventLogs, erc20Abi } from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import * as S from "../src/chain/seed.ts"; import * as T from "../src/chain/onetap.ts";
const RPC = "http://127.0.0.1:8548", API = "https://api.montramarkets.xyz";
const chain = { id: 99901, name: "fork", nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const acct = privateKeyToAccount(generatePrivateKey()), pub = createPublicClient({ chain, transport: http(RPC, { timeout: 120000 }) }), wal = createWalletClient({ chain, transport: http(RPC, { timeout: 120000 }), account: acct });
const rpc = (method, params) => fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).then((r) => r.json());
const get = (p) => fetch(API + p).then((r) => r.json());
await rpc("anvil_setCode", ["0x0000000000000000000000000000000000000064", "0x4360005260206000f3"]);
await rpc("anvil_setBalance", [acct.address, "0x" + parseEther("100").toString(16)]);
const N = +(process.argv[2] ?? 8), SHARE = 10;
const pl = (await get("/api/composites/assets?limit=60&kind=launch")).assets ?? [];
const want = ["BLOB", "LEASH", "Troy", "HERMES", "EQTR", "UNSEEN", "LiquidV", "IMG"];
const snap = await (await fetch("https://montramuseum.fun/museum/snapshot.json")).json(); const toks = Array.isArray(snap.tokens) ? snap.tokens : Object.values(snap.tokens);
const pick = N > 8 ? toks.slice(0, N) : want.map((s) => toks.find((t) => t.symbol === s)).filter(Boolean).slice(0, N);
const legs = [], rewards = new Map();
for (const t of pick) {
  const as = (await get(`/api/composites/assets?search=${t.address}&limit=3`)).assets.find((x) => x.address === t.address.toLowerCase()); if (!as?.route?.hops) { console.log("no route", t.symbol); continue; }
  const p = (await get(`/api/tokens/${t.address}`)).priceUsd;
  legs.push({ s: t.symbol, address: t.address.toLowerCase(), units: BigInt(Math.round((SHARE / pick.length / p) * 1e6)) * 10n ** 12n, hops: as.route.hops, usd: SHARE / pick.length, claim: !!as.rewardAsset });
  if (as.rewardAsset) { const ra = (as.rewardAsset.address ?? as.rewardAsset).toLowerCase(); rewards.set(/^0x0+$/.test(ra) ? S.WHYPE.toLowerCase() : ra, 1); }
}
for (const a of rewards.keys()) if (!legs.some((l) => l.address === a)) { const as = a === S.WHYPE.toLowerCase() ? null : (await get(`/api/composites/assets?search=${a}&limit=3`)).assets.find((x) => x.address === a); legs.push({ s: as?.symbol ?? "WHYPE", address: a, units: 1000000n, hops: as?.route?.hops ?? null, usd: 0, claim: false }); }
legs.sort((a, b) => (BigInt(a.address) < BigInt(b.address) ? -1 : 1));
let mask = 0n; legs.forEach((l, i) => { if (l.claim) mask |= 1n << BigInt(i); });
console.log(legs.length, "legs", legs.map((l) => l.s + ":" + (l.hops?.length ?? 0)).join(" "));
const plan = await T.planTap(pub, legs); console.log("cost", formatEther(plan.cost), "cap", formatEther(plan.value));
const dl = BigInt(Math.floor(Date.now() / 1000) + 3600);
const tx = await T.buildTap(pub, acct.address, { name: "One Tap", symbol: "TAP", claimMask: mask }, plan.legs, plan.value, dl).catch((e) => { console.log("SIM FAIL", e.shortMessage ?? e.message, e.cause?.data ?? e.cause?.cause?.data ?? ""); process.exit(1); });
const b0 = await pub.getBalance({ address: acct.address });
const r = await pub.waitForTransactionReceipt({ hash: await wal.sendTransaction({ to: tx.to, data: tx.data, value: tx.value }) });
const bal = (t, a) => pub.readContract({ address: t, abi: erc20Abi, functionName: "balanceOf", args: [a] });
console.log("ONE TX", r.status, "gas", r.gasUsed, "limit", (await pub.getBlock()).gasLimit, "paid", formatEther(b0 - (await pub.getBalance({ address: acct.address }))));
console.log("nonce used", await pub.getTransactionCount({ address: acct.address }), "composite", tx.composite, "shares", formatEther(await bal(tx.composite, acct.address)), "isComposite", await pub.readContract({ address: S.FACTORY, abi: S.FACTORY_ABI, functionName: "isComposite", args: [tx.composite] }));
let left = 0n; for (const l of legs) left += (await bal(l.address, T.MULTICALL3)) * 1n; const al = await Promise.all(legs.map((l) => pub.readContract({ address: l.address, abi: erc20Abi, functionName: "allowance", args: [T.MULTICALL3, S.FACTORY] })));
console.log("left in Multicall3: tokens", left, "hype", await pub.getBalance({ address: T.MULTICALL3 }), "shares", await bal(tx.composite, T.MULTICALL3), "allowances", al.reduce((a, b) => a + b, 0n));
const ev = parseEventLogs({ abi: S.FACTORY_ABI, eventName: "CompositeCreated", logs: r.logs })[0]; console.log("maker recorded", ev.args.creator);
// replaying the same transaction must fail whole, never strand shares
try { await pub.call({ account: acct.address, to: tx.to, data: tx.data, value: tx.value }); console.log("REPLAY PASSED (bad)"); } catch (e) { console.log("stale replay refused:", (e.shortMessage ?? "").slice(0, 60)); }
