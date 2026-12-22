// Fork test of the museum's launch flow: buy the seed (one Universal Router call), approve, create, then zap in.
// anvil --fork-url https://rpc.montramarkets.xyz --port 8548 --chain-id 99901 --hardfork prague ; node scripts/fork-launch.mjs [--slip]
import { createPublicClient, createWalletClient, http, parseEther, formatEther, parseEventLogs } from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import * as S from "../src/chain/seed.ts";
const RPC = process.env.RPC ?? "http://127.0.0.1:8548";
const chain = { id: 99901, name: "fork", nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const acct = privateKeyToAccount(generatePrivateKey());
const pub = createPublicClient({ chain, transport: http(RPC) });
const wal = createWalletClient({ chain, transport: http(RPC), account: acct });
const rpc = (method, params) => fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).then((r) => r.json());
await rpc("anvil_setCode", ["0x0000000000000000000000000000000000000064", "0x4360005260206000f3"]);
await rpc("anvil_setBalance", [acct.address, "0x" + parseEther("100").toString(16)]);
const API = "https://api.montramarkets.xyz";
const get = (p) => fetch(API + p).then((r) => r.json());
const SHARE = 5; // $ per share
const core = [["BLOB", "0x547a2a9c5af6e4372ead794e80eaf3f42dbbaaac", 30], ["LEASH", "0x0d442948a8748f0296af853c85ec054d875c010f", 20], ["IMG", "0x50406a751c7daf490b38e4ca118243c2e3b6fafc", 20], ["MONTRA", "0x063f7cc5339f92a5fd7baf3d22233044fda1f327", 30]];
const hype = (await get("/api/composites/assets?limit=3")).assets.find((a) => a.kind === "wrapped").usd;
const legs = [];
for (const [s, a, w] of core) {
  const as = (await get(`/api/composites/assets?search=${a}&limit=3`)).assets.find((x) => x.address === a);
  const t = await get(`/api/tokens/${a}`);
  const usd = SHARE * w / 100;
  const units = BigInt(Math.round((usd / t.priceUsd) * 1e6)) * 10n ** 12n;
  legs.push({ s, address: a, units, hops: as.route.hops, usd, claim: ["holders", "splitter"].includes(t.recipientKind), reward: as.rewardAsset });
}
// reward legs
legs.push({ s: "WHYPE", address: S.WHYPE.toLowerCase(), units: 1000000n, hops: null, usd: 0 });
const kntq = (await get(`/api/composites/assets?search=0xe45a355d9e9cad2ad85f2d03e3ee3102a036acf0&limit=3`)).assets.find((x) => x.symbol === "KNTQ");
legs.push({ s: "KNTQ", address: kntq.address, units: 1000000n, hops: kntq.route.hops, usd: 0 });
console.log("HYPE $" + hype, legs.map((l) => `${l.s}:${l.units}`).join(" "));
const plan = await S.planSeed(pub, legs, hype);
for (const l of plan.legs) console.log(" plan", legs.find((x) => x.address === l.address).s, l.kind, formatEther(l.amountIn), "HYPE → quoted", l.quotedOut.toString(), "need", l.units.toString());
const dl = BigInt(Math.floor(Date.now() / 1000) + 3600);
const tx = S.encodeSeed(plan.legs, dl, process.argv.includes("--slip"));
console.log("seed value", formatEther(tx.value), "HYPE");
const bal0 = await pub.getBalance({ address: acct.address });
try { await pub.call({ account: acct.address, to: tx.to, data: tx.data, value: tx.value }); } catch (e) { console.log("SIM FAIL", e.shortMessage ?? e.message, e.cause?.data ?? ""); process.exit(1); }
let h = await wal.sendTransaction({ to: tx.to, data: tx.data, value: tx.value });
let r = await pub.waitForTransactionReceipt({ hash: h });
console.log("seed tx", r.status, "gas", r.gasUsed, "spent", formatEther(bal0 - (await pub.getBalance({ address: acct.address }))));
for (const l of legs) { const b = await pub.readContract({ address: l.address, abi: S.ERC20, functionName: "balanceOf", args: [acct.address] }); console.log("  ", l.s, b >= l.units ? "ok" : "SHORT", b.toString(), "/", l.units.toString()); }
// approve + create
const sorted = [...legs].sort((a, b) => (BigInt(a.address) < BigInt(b.address) ? -1 : 1));
let mask = 0n; sorted.forEach((l, i) => { if (l.claim) mask |= 1n << BigInt(i); });
for (const l of sorted) { h = await wal.sendTransaction({ to: l.address, data: S.encodeApprove(S.FACTORY, l.units) }); await pub.waitForTransactionReceipt({ hash: h }); }
h = await wal.sendTransaction({ to: S.FACTORY, data: S.encodeCreate("Museum Test", "MTEST", sorted.map((l) => l.address), sorted.map((l) => l.units), mask) });
r = await pub.waitForTransactionReceipt({ hash: h });
const own = r.logs.filter((l) => l.address.toLowerCase() === S.FACTORY.toLowerCase());
const made = parseEventLogs({ abi: S.FACTORY_ABI, eventName: "CompositeCreated", logs: own })[0];
console.log("create", r.status, "composite", made?.args.composite, "mask", mask);
const comp = made.args.composite;
console.log("  shares held", formatEther(await pub.readContract({ address: comp, abi: S.COMPOSITE_ABI, functionName: "balanceOf", args: [acct.address] })));
// zap in 2 more shares
const routes = sorted.map((l) => (l.address.toLowerCase() === S.WHYPE.toLowerCase() ? [] : l.hops));
const spent = await S.quoteZap(pub, comp, 2n * 10n ** 18n, routes, acct.address, await pub.getBalance({ address: acct.address }));
const maxSpend = S.zapBounds(spent, sorted.map((l) => l.address), [S.WHYPE, kntq.address, "0x063f7cc5339f92a5fd7baf3d22233044fda1f327"]);
const val = maxSpend.reduce((a, b) => a + b, 0n);
h = await wal.sendTransaction({ to: S.ZAP, data: S.encodeZap(comp, 2n * 10n ** 18n, routes, maxSpend, acct.address, dl), value: val });
r = await pub.waitForTransactionReceipt({ hash: h });
console.log("zapIn", r.status, "quoted", formatEther(spent.reduce((a, b) => a + b, 0n)), "HYPE; shares now", formatEther(await pub.readContract({ address: comp, abi: S.COMPOSITE_ABI, functionName: "balanceOf", args: [acct.address] })));
