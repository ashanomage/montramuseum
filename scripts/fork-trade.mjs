// Fork test: buy and sell from the museum, single-pool and routed tokens. Needs anvil on 8548 (see fork-onetap.mjs).
import { createPublicClient, createWalletClient, http, parseEther, formatEther, erc20Abi } from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import * as T from "../src/chain/trade.ts";
const RPC = "http://127.0.0.1:8548", chain = { id: 99901, name: "fork", nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const acct = privateKeyToAccount(generatePrivateKey()), pub = createPublicClient({ chain, transport: http(RPC, { timeout: 60000 }) }), wal = createWalletClient({ chain, transport: http(RPC, { timeout: 60000 }), account: acct });
await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "anvil_setBalance", params: [acct.address, "0x" + parseEther("50").toString(16)] }) });
const send = async (c) => { const r = await pub.waitForTransactionReceipt({ hash: await wal.sendTransaction(c) }); if (r.status !== "success") throw new Error("reverted"); return r; };
const dl = () => BigInt(Math.floor(Date.now() / 1000) + 3600);
for (const [s, a] of [["LEASH", "0x0d442948a8748f0296af853c85ec054d875c010f"], ["BLOB", "0x547a2a9c5af6e4372ead794e80eaf3f42dbbaaac"], ["IMG", "0x50406a751c7daf490b38e4ca118243c2e3b6fafc"]]) {
  const hops = (await (await fetch(`https://api.montramarkets.xyz/api/composites/assets?search=${a}&limit=3`)).json()).assets.find((x) => x.address === a).route.hops;
  const bal = () => pub.readContract({ address: a, abi: erc20Abi, functionName: "balanceOf", args: [acct.address] });
  const q = await T.quoteBuy(pub, hops, parseEther("0.2")); await send(T.buyCall(a, hops, parseEther("0.2"), T.floorOf(q, 100), dl())); const got = await bal();
  for (const part of [2n, 1n]) { const amt = (await bal()) / part, sq = await T.quoteSell(pub, a, hops, amt), b0 = await pub.getBalance({ address: acct.address }); const { permits, sale } = await T.sellCalls(pub, acct.address, a, hops, amt, T.floorOf(sq, 100), dl()); for (const p of permits) await send(p); await send(sale);
    console.log(s, hops.length + " pool(s)", part === 2n ? `bought exact quote ${got === q};` : "", "sale signatures:", permits.length + 1, "quoted", (+formatEther(sq)).toFixed(5), "got", (+formatEther((await pub.getBalance({ address: acct.address })) - b0)).toFixed(5)); }
  console.log("  left", await bal());
}
console.log("router holds", await pub.getBalance({ address: T.LAUNCH_ROUTER }));
