// Buying and selling one token for HYPE from the museum. Plain, erasable TypeScript (browser and fork test).
// A buy is always one signature: HYPE goes to the Universal Router, the token comes to the visitor, any change comes back.
// A sale spends a token, so the router needs the visitor's permission once per token. Montra's tokens have no signed
// permit, so a plain wallet signs that permission the first time it sells a token (and never again for it); a wallet
// that can batch signs permission and sale together, once.
import { encodeAbiParameters, encodeFunctionData, maxUint256, parseAbi, parseAbiParameters, type Address, type Hex, type PublicClient } from "viem";
import { encodeApprove, ERC20, NATIVE, pathFromHype, QUOTER, QUOTER_ABI, UR, UR_ABI, type Hop } from "./seed.ts";

/** Montra's own single-pool router (registry name "router"): takes one plain approval. */
export const LAUNCH_ROUTER = "0xc6E9a8E1a99023B67067B8A3605403b8d7B3A157" as Address;
export const PERMIT2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3" as Address;
const LR_ABI = parseAbi([
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "struct Swap { PoolKey key; bool zeroForOne; uint128 amountIn; uint128 minAmountOut; address recipient; uint256 deadline; }",
  "function swapExactIn(Swap s) payable returns (uint256)",
]);
const P2_ABI = parseAbi(["function allowance(address owner, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)", "function approve(address token, address spender, uint160 amount, uint48 expiration)"]);
const MAX160 = (1n << 160n) - 1n;
export type TxCall = { to: Address; data: Hex; value?: bigint };
const lc = (a: string) => a.toLowerCase();

/** The same pools the other way: from the token back to native HYPE, each named by the currency it arrives in. */
export function pathToHype(token: string, hops: Hop[]) {
  let cur = lc(token);
  return [...hops].reverse().map((h) => {
    const next = lc(h.currency0) === cur ? h.currency1 : h.currency0;
    cur = lc(next);
    return { intermediateCurrency: next as Address, fee: h.fee, tickSpacing: h.tickSpacing, hooks: h.hooks as Address, hookData: "0x" as Hex };
  });
}
async function quote(pub: PublicClient, from: Address, path: ReturnType<typeof pathFromHype>, amount: bigint) {
  const { result } = await pub.simulateContract({ address: QUOTER, abi: QUOTER_ABI, functionName: "quoteExactInput", args: [{ exactCurrency: from, path, exactAmount: amount }] });
  return result[0];
}
export const quoteBuy = (pub: PublicClient, hops: Hop[], hypeIn: bigint) => quote(pub, NATIVE, pathFromHype(hops), hypeIn);
export const quoteSell = (pub: PublicClient, token: Address, hops: Hop[], amount: bigint) => quote(pub, token, pathToHype(token, hops), amount);
export const floorOf = (quoted: bigint, slipBps: number) => (quoted * BigInt(10_000 - slipBps)) / 10_000n;

const PATHKEY = "(address intermediateCurrency, uint24 fee, int24 tickSpacing, address hooks, bytes hookData)";
function v4Swap(from: Address, to: Address, path: ReturnType<typeof pathFromHype>, amount: bigint, min: bigint, deadline: bigint, native: boolean): Hex {
  const v4 = encodeAbiParameters(parseAbiParameters("bytes, bytes[]"), ["0x070c0f", [   // SWAP_EXACT_IN, SETTLE_ALL, TAKE_ALL
    encodeAbiParameters(parseAbiParameters(`(address currencyIn, ${PATHKEY}[] path, uint256[] minHopPriceX36, uint128 amountIn, uint128 amountOutMinimum)`), [{ currencyIn: from, path, minHopPriceX36: [], amountIn: amount, amountOutMinimum: min }]),
    encodeAbiParameters(parseAbiParameters("address, uint256"), [from, amount]),
    encodeAbiParameters(parseAbiParameters("address, uint256"), [to, min]),
  ]]);
  const sweep = encodeAbiParameters(parseAbiParameters("address, address, uint256"), [NATIVE, "0x0000000000000000000000000000000000000001", 0n]);
  return encodeFunctionData({ abi: UR_ABI, functionName: "execute", args: native ? ["0x1004", [v4, sweep], deadline] : ["0x10", [v4], deadline] });
}

export const buyCall = (token: Address, hops: Hop[], hypeIn: bigint, min: bigint, deadline: bigint): TxCall =>
  ({ to: UR, data: v4Swap(NATIVE, token, pathFromHype(hops), hypeIn, min, deadline, true), value: hypeIn });

/** The sale, and whatever permission is still missing for it (none after the first sale of a token). */
export async function sellCalls(pub: PublicClient, user: Address, token: Address, hops: Hop[], amount: bigint, min: bigint, deadline: bigint): Promise<{ permits: TxCall[]; sale: TxCall }> {
  const permits: TxCall[] = [];
  const h = hops[0];
  if (hops.length === 1 && lc(h.currency0) === NATIVE) {   // paired with HYPE itself: Montra's router, one plain approval
    if ((await pub.readContract({ address: token, abi: ERC20, functionName: "allowance", args: [user, LAUNCH_ROUTER] })) < amount) permits.push({ to: token, data: encodeApprove(LAUNCH_ROUTER, maxUint256) });
    const key = { currency0: h.currency0 as Address, currency1: h.currency1 as Address, fee: h.fee, tickSpacing: h.tickSpacing, hooks: h.hooks as Address };
    return { permits, sale: { to: LAUNCH_ROUTER, data: encodeFunctionData({ abi: LR_ABI, functionName: "swapExactIn", args: [{ key, zeroForOne: false, amountIn: amount, minAmountOut: min, recipient: user, deadline }] }) } };
  }
  const [a, p] = await Promise.all([
    pub.readContract({ address: token, abi: ERC20, functionName: "allowance", args: [user, PERMIT2] }),
    pub.readContract({ address: PERMIT2, abi: P2_ABI, functionName: "allowance", args: [user, token, UR] }),
  ]);
  if (a < amount) permits.push({ to: token, data: encodeApprove(PERMIT2, maxUint256) });
  if (p[0] < amount || BigInt(p[1]) < deadline) permits.push({ to: PERMIT2, data: encodeFunctionData({ abi: P2_ABI, functionName: "approve", args: [token, UR, MAX160, Number(deadline) + 365 * 86400] }) });
  return { permits, sale: { to: UR, data: v4Swap(token, NATIVE, pathToHype(token, hops), amount, min, deadline, false) } };
}
