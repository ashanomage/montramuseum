// One signature, HYPE in, composite out. Plain, erasable TypeScript (runs in the browser and in scripts/fork-onetap.mjs).
//
// The whole launch is one transaction to Multicall3, the public contract every EVM chain shares (Montra's chain has it at
// the usual address). Inside that single transaction, all or nothing:
//   1. the Universal Router buys exactly what the first share needs of every token, and returns the HYPE it didn't use
//   2. the factory is approved for exactly those amounts (it spends them all: no allowance is left behind)
//   3. the factory creates the composite
//   4. the share goes to the visitor
//   5. a guard reads the visitor's balance of the composite and undoes everything unless the share arrived
// Multicall3 keeps nothing between transactions, so nothing may be left in it: 1 delivers exact amounts and sweeps the
// change straight to the visitor, and 5 makes 4 certain (the composite's address is known only from a simulation).
import { decodeFunctionResult, encodeAbiParameters, encodeFunctionData, parseAbi, parseAbiParameters, type Address, type Hex, type PublicClient } from "viem";
import { COMPOSITE_ABI, encodeApprove, encodeCreate, FACTORY, FACTORY_ABI, NATIVE, QUOTER, UR, UR_ABI, WHYPE, type Hop, type SeedLeg } from "./seed.ts";

export const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11" as Address;
const MC_ABI = parseAbi([
  "struct Call3Value { address target; bool allowFailure; uint256 value; bytes callData; }",
  "struct Result { bool success; bytes returnData; }",
  "function aggregate3Value(Call3Value[] calls) payable returns (Result[] returnData)",
]);
const QOUT_ABI = parseAbi([
  "struct PathKey { address intermediateCurrency; uint24 fee; int24 tickSpacing; address hooks; bytes hookData; }",
  "struct QuoteExactParams { address exactCurrency; PathKey[] path; uint128 exactAmount; }",
  "function quoteExactOutput(QuoteExactParams params) returns (uint256 amountIn, uint256 gasEstimate)",
]);
const XFER = parseAbi(["function transfer(address to, uint256 amount) returns (bool)"]);
/** The creator receives 0.999 of the first share; 0.001 stays locked in the composite for good. */
export const FIRST_SHARE = 999n * 10n ** 15n;
const lc = (a: string) => a.toLowerCase();

/** The pools from native HYPE to a token, each named by the currency it starts from (how exact-output routes are written). */
export function pathOut(hops: Hop[]) {
  let cur = NATIVE as string;
  return hops.map((h) => {
    const from = cur;
    cur = lc(h.currency0) === lc(cur) ? h.currency1 : h.currency0;
    return { intermediateCurrency: from as Address, fee: h.fee, tickSpacing: h.tickSpacing, hooks: h.hooks as Address, hookData: "0x" as Hex };
  });
}
export type TapLeg = SeedLeg & { cost: bigint; max: bigint };

/** What each token costs in HYPE for exactly the units one share needs, with a cap for moves before it lands. */
export async function planTap(pub: PublicClient, legs: SeedLeg[], slipBps = 300n): Promise<{ legs: TapLeg[]; cost: bigint; value: bigint }> {
  const out = await Promise.all(legs.map(async (l): Promise<TapLeg> => {
    if (lc(l.address) === lc(WHYPE)) return { ...l, cost: l.units, max: l.units };
    if (!l.hops?.length) throw new Error(`No pool path from HYPE for ${l.address}`);
    const { result } = await pub.simulateContract({ address: QUOTER, abi: QOUT_ABI, functionName: "quoteExactOutput", args: [{ exactCurrency: l.address, path: pathOut(l.hops), exactAmount: l.units }] });
    return { ...l, cost: result[0], max: (result[0] * (10_000n + slipBps)) / 10_000n + 10n ** 9n };
  }));
  return { legs: out, cost: out.reduce((a, l) => a + l.cost, 0n), value: out.reduce((a, l) => a + l.max, 0n) };
}

const PATHKEY = "(address intermediateCurrency, uint24 fee, int24 tickSpacing, address hooks, bytes hookData)";
const cat = (xs: number[]) => ("0x" + xs.map((x) => x.toString(16).padStart(2, "0")).join("")) as Hex;
/** Buy exact amounts of every token with HYPE: the tokens to `holder`, the change to `change`. */
export function encodeBuyExact(legs: { address: Address; units: bigint; max: bigint; hops: Hop[] | null }[], holder: Address, change: Address, deadline: bigint): Hex {
  const wrap = legs.find((l) => lc(l.address) === lc(WHYPE)), swaps = legs.filter((l) => l !== wrap);
  const commands: number[] = [], inputs: Hex[] = [];
  if (wrap) { commands.push(0x0b); inputs.push(encodeAbiParameters(parseAbiParameters("address, uint256"), [holder, wrap.units])); }
  if (swaps.length) {
    const actions: number[] = [], params: Hex[] = [];
    for (const l of swaps) {
      actions.push(0x09); // SWAP_EXACT_OUT
      params.push(encodeAbiParameters(parseAbiParameters(`(address currencyOut, ${PATHKEY}[] path, uint256[] minHopPriceX36, uint128 amountOut, uint128 amountInMaximum)`), [{ currencyOut: l.address, path: pathOut(l.hops!), minHopPriceX36: [], amountOut: l.units, amountInMaximum: l.max }]));
    }
    actions.push(0x0b); params.push(encodeAbiParameters(parseAbiParameters("address, uint256, bool"), [NATIVE, 0n, false])); // SETTLE what is owed from the HYPE sent
    for (const l of swaps) { actions.push(0x0e); params.push(encodeAbiParameters(parseAbiParameters("address, address, uint256"), [l.address, holder, l.units])); } // TAKE exactly the units
    commands.push(0x10); inputs.push(encodeAbiParameters(parseAbiParameters("bytes, bytes[]"), [cat(actions), params]));
  }
  commands.push(0x04); inputs.push(encodeAbiParameters(parseAbiParameters("address, address, uint256"), [NATIVE, change, 0n])); // SWEEP the change
  return encodeFunctionData({ abi: UR_ABI, functionName: "execute", args: [cat(commands), inputs, deadline] });
}

type C3 = { target: Address; allowFailure: boolean; value: bigint; callData: Hex };
export type Recipe = { name: string; symbol: string; claimMask: bigint };
const call = (target: Address, callData: Hex, value = 0n): C3 => ({ target, allowFailure: false, value, callData });

/** The one transaction. `legs` must be in rising address order, as the factory wants them. Simulated before it is returned. */
export async function buildTap(pub: PublicClient, user: Address, r: Recipe, legs: TapLeg[], value: bigint, deadline: bigint) {
  const head = [
    call(UR, encodeBuyExact(legs, MULTICALL3, user, deadline), value),
    ...legs.map((l) => call(l.address, encodeApprove(FACTORY, l.units))),
    call(FACTORY, encodeCreate(r.name, r.symbol, legs.map((l) => l.address), legs.map((l) => l.units), r.claimMask)),
  ];
  const enc = (calls: C3[]) => encodeFunctionData({ abi: MC_ABI, functionName: "aggregate3Value", args: [calls] });
  const sim = await pub.call({ account: user, to: MULTICALL3, data: enc(head), value });
  const res = decodeFunctionResult({ abi: MC_ABI, functionName: "aggregate3Value", data: sim.data! });
  const composite = decodeFunctionResult({ abi: FACTORY_ABI, functionName: "create", data: res[res.length - 1].returnData });
  const code = await pub.getCode({ address: composite });
  if (code && code !== "0x") throw new Error("That address is taken; try again.");
  const guard = encodeFunctionData({ abi: UR_ABI, functionName: "execute", args: ["0x0e", [encodeAbiParameters(parseAbiParameters("address, address, uint256"), [user, composite, FIRST_SHARE])], deadline] }); // BALANCE_CHECK_ERC20
  const data = enc([...head, call(composite, encodeFunctionData({ abi: XFER, functionName: "transfer", args: [user, FIRST_SHARE] })), call(UR, guard)]);
  await pub.call({ account: user, to: MULTICALL3, data, value });
  return { to: MULTICALL3, data, value, composite };
}
/** The same launch for a wallet that batches: the visitor's own account makes the calls, so it is also the recorded maker. */
export function batchTap(user: Address, r: Recipe, legs: TapLeg[], value: bigint, deadline: bigint) {
  return [
    { to: UR, data: encodeBuyExact(legs, user, user, deadline), value },
    ...legs.map((l) => ({ to: l.address, data: encodeApprove(FACTORY, l.units) })),
    { to: FACTORY, data: encodeCreate(r.name, r.symbol, legs.map((l) => l.address), legs.map((l) => l.units), r.claimMask) },
  ];
}
export { COMPOSITE_ABI };
