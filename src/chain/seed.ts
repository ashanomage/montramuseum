// Launching a composite from the museum, with the visitor's own wallet. Plain, erasable TypeScript that imports only
// viem, so the same code runs in the browser and in the fork test (node scripts/fork-launch.mjs).
//
// A creator seeds the first share with the tokens themselves: the factory pulls units[i] of every asset.
// Most visitors don't hold all of them, so step 1 buys them all in ONE transaction through Montra's Universal Router
// (Uniswap's, named in Montra's registry): exact-input swaps from HYPE along each token's own pool path, settled with the
// HYPE sent, leftovers swept back. Step 2 approves the factory for each token (batched where the wallet can), step 3
// creates. Nothing here holds the visitor's funds or keys.
import { encodeAbiParameters, encodeFunctionData, parseAbi, parseAbiParameters, type Address, type Hex, type PublicClient } from "viem";

export const UR = "0xA13f7611115752DEB2B13813BDDE16A5073e4b45" as Address;
export const QUOTER = "0x379F556c5a748BD7Cc9baF0F7A344094Ac1814f5" as Address;
export const FACTORY = "0x8263E6DA770ee872c48A57E934Fc633f519205ab" as Address;
export const ZAP = "0x8D92c4691A737840C7555Fc00FbbB84df5190490" as Address;
export const REGISTRY = "0xF1E2FA75422F889e565F3142bdbf60B28dce2aa7" as Address;
export const WHYPE = "0xbA876237B0F021A6c6D852d6c26E107997cC5E81" as Address;
export const NATIVE = "0x0000000000000000000000000000000000000000" as Address;
const MSG_SENDER = "0x0000000000000000000000000000000000000001" as Address;

export type Hop = { currency0: string; currency1: string; fee: number; tickSpacing: number; hooks: string };
export type SeedLeg = { address: Address; units: bigint; hops: Hop[] | null; usd: number };
export type PlannedLeg = SeedLeg & { amountIn: bigint; quotedOut: bigint; kind: "swap" | "wrap" | "held" };

export const QUOTER_ABI = parseAbi([
  "struct PathKey { address intermediateCurrency; uint24 fee; int24 tickSpacing; address hooks; bytes hookData; }",
  "struct QuoteExactParams { address exactCurrency; PathKey[] path; uint128 exactAmount; }",
  "function quoteExactInput(QuoteExactParams params) returns (uint256 amountOut, uint256 gasEstimate)",
]);
export const UR_ABI = parseAbi(["function execute(bytes commands, bytes[] inputs, uint256 deadline) payable"]);
export const ERC20 = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
]);
export const FACTORY_ABI = parseAbi([
  "function create(string name, string symbol, address[] assets, uint256[] units, uint256 claimMask) returns (address composite)",
  "function isComposite(address composite) view returns (bool)",
  "event CompositeCreated(address indexed composite, address indexed creator, uint256 index, address[] assets, uint256[] balances, uint256 claimMask, string name, string symbol)",
  "error BadAssets()", "error BelowFloor(address asset)", "error RewardNotHeld(address leg, address reward)", "error NoCode(address account)", "error Inexact(address asset)",
]);
export const ZAP_ABI = parseAbi([
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "struct Buy { address composite; uint256 shares; PoolKey[][] routes; uint256[] maxSpend; address to; uint256 deadline; }",
  "function zapIn(Buy b) payable returns (uint256[] spent)",
  "error Expired(uint256 deadline)", "error BadRoute(uint256 index)", "error PartialFill(uint256 index)", "error Slipped(uint256 index, uint256 amount, uint256 bound)", "error Short(uint256 sent, uint256 needed)",
]);
export const COMPOSITE_ABI = parseAbi([
  "function assets() view returns (address[])",
  "function previewMint(uint256 shares) view returns (uint256[])",
  "function totalSupply() view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
]);

const lc = (a: string) => a.toLowerCase();
/** A token's pool path from native HYPE, as v4 PathKeys (each names the currency it arrives in). */
export function pathFromHype(hops: Hop[]) {
  let cur = NATIVE as string;
  return hops.map((h) => {
    const next = lc(h.currency0) === lc(cur) ? h.currency1 : h.currency0;
    cur = next;
    return { intermediateCurrency: next as Address, fee: h.fee, tickSpacing: h.tickSpacing, hooks: h.hooks as Address, hookData: "0x" as Hex };
  });
}
export const poolKeys = (hops: Hop[]) => hops.map((h) => ({ currency0: h.currency0 as Address, currency1: h.currency1 as Address, fee: h.fee, tickSpacing: h.tickSpacing, hooks: h.hooks as Address }));
/** Only v4 hops (hookless or a Montra launch pool) go through the router; outside venues need the zap's own path. */
export const v4Only = (hops: Hop[]) => hops.every((h) => !(h.fee === 0 && h.tickSpacing === 0) || lc(h.hooks) === lc(NATIVE));

export async function quoteIn(pub: PublicClient, hops: Hop[], amountIn: bigint): Promise<bigint> {
  const { result } = await pub.simulateContract({ address: QUOTER, abi: QUOTER_ABI, functionName: "quoteExactInput", args: [{ exactCurrency: NATIVE, path: pathFromHype(hops), exactAmount: amountIn }] });
  return result[0];
}

/**
 * How much HYPE to spend on each leg so it delivers at least `units`. Starts from the USD value, quotes, then scales
 * (twice) by what came back, plus a margin for price moves before the trade lands.
 */
export async function planSeed(pub: PublicClient, legs: SeedLeg[], hypeUsd: number, held: Record<string, bigint> = {}, marginBps = 300n): Promise<{ legs: PlannedLeg[]; value: bigint }> {
  const out: PlannedLeg[] = [];
  for (const l of legs) {
    const have = held[lc(l.address)] ?? 0n;
    if (have >= l.units) { out.push({ ...l, amountIn: 0n, quotedOut: have, kind: "held" }); continue; }
    if (lc(l.address) === lc(WHYPE)) { out.push({ ...l, amountIn: l.units - have, quotedOut: l.units, kind: "wrap" }); continue; }
    if (!l.hops?.length) throw new Error(`No pool path from HYPE for ${l.address}`);
    const need = l.units - have;
    // a floor-sized reward leg: spend a token amount of HYPE (0.0001), it buys far more than the floor
    let amt = l.usd > 0 ? BigInt(Math.ceil((l.usd / hypeUsd) * 1e18 * (Number(need) / Number(l.units)))) : 10n ** 13n;
    if (amt < 10n ** 12n) amt = 10n ** 12n;
    let got = await quoteIn(pub, l.hops, amt);
    for (let i = 0; i < 2 && l.usd > 0 && got > 0n && (got < need || got > (need * 13n) / 10n); i++) {
      amt = (amt * need) / got + 1n;
      got = await quoteIn(pub, l.hops, amt);
    }
    if (got === 0n) throw new Error(`The pools for ${l.address} returned nothing for that size`);
    const amountIn = (amt * (10_000n + marginBps)) / 10_000n;
    out.push({ ...l, amountIn, quotedOut: got, kind: "swap" });
  }
  const value = out.reduce((x, l) => x + (l.kind === "held" ? 0n : l.amountIn), 0n);
  return { legs: out, value };
}

const PATHKEY = "(address intermediateCurrency, uint24 fee, int24 tickSpacing, address hooks, bytes hookData)";
/**
 * One Universal Router call: WRAP_ETH for WHYPE, then V4_SWAP (SWAP_EXACT_IN per token, SETTLE the HYPE from the router's
 * balance, TAKE_ALL of each token to the sender with the units as the floor), then SWEEP what HYPE is left back.
 * `hopSlippage` switches to the newer v4-periphery ExactInputParams layout (with maxHopSlippage).
 */
export function encodeSeed(plan: PlannedLeg[], deadline: bigint, hopSlippage = true) {
  const swaps = plan.filter((l) => l.kind === "swap");
  const wrap = plan.find((l) => l.kind === "wrap");
  const commands: number[] = [];
  const inputs: Hex[] = [];
  if (wrap) {
    commands.push(0x0b); // WRAP_ETH
    inputs.push(encodeAbiParameters(parseAbiParameters("address, uint256"), [MSG_SENDER, wrap.amountIn]));
  }
  if (swaps.length) {
    const actions: number[] = [];
    const params: Hex[] = [];
    for (const l of swaps) {
      actions.push(0x07); // SWAP_EXACT_IN
      const path = pathFromHype(l.hops!);
      params.push(hopSlippage
        ? encodeAbiParameters(parseAbiParameters(`(address currencyIn, ${PATHKEY}[] path, uint256[] maxHopSlippage, uint128 amountIn, uint128 amountOutMinimum)`), [{ currencyIn: NATIVE, path, maxHopSlippage: [], amountIn: l.amountIn, amountOutMinimum: 0n }])
        : encodeAbiParameters(parseAbiParameters(`(address currencyIn, ${PATHKEY}[] path, uint128 amountIn, uint128 amountOutMinimum)`), [{ currencyIn: NATIVE, path, amountIn: l.amountIn, amountOutMinimum: 0n }]));
    }
    actions.push(0x0b); // SETTLE native, OPEN_DELTA, paid by the router (it holds the HYPE sent)
    params.push(encodeAbiParameters(parseAbiParameters("address, uint256, bool"), [NATIVE, 0n, false]));
    for (const l of swaps) {
      actions.push(0x0f); // TAKE_ALL: every token to the sender, at least the units the share needs
      params.push(encodeAbiParameters(parseAbiParameters("address, uint256"), [l.address, l.units]));
    }
    commands.push(0x10); // V4_SWAP
    inputs.push(encodeAbiParameters(parseAbiParameters("bytes, bytes[]"), [("0x" + actions.map((a) => a.toString(16).padStart(2, "0")).join("")) as Hex, params]));
  }
  commands.push(0x04); // SWEEP native back to the sender
  inputs.push(encodeAbiParameters(parseAbiParameters("address, address, uint256"), [NATIVE, MSG_SENDER, 0n]));
  const data = encodeFunctionData({ abi: UR_ABI, functionName: "execute", args: [("0x" + commands.map((c) => c.toString(16).padStart(2, "0")).join("")) as Hex, inputs, deadline] });
  const value = plan.reduce((x, l) => x + (l.kind === "swap" || l.kind === "wrap" ? l.amountIn : 0n), 0n);
  return { to: UR, data, value };
}

export function encodeCreate(name: string, symbol: string, assets: Address[], units: bigint[], claimMask: bigint) {
  return encodeFunctionData({ abi: FACTORY_ABI, functionName: "create", args: [name, symbol, assets, units, claimMask] });
}
export const encodeApprove = (spender: Address, amount: bigint) => encodeFunctionData({ abi: ERC20, functionName: "approve", args: [spender, amount] });

/** The zap's own price for `shares` of a composite, asked with nothing bounded, as the address that will send it. */
export async function quoteZap(pub: PublicClient, composite: Address, shares: bigint, routes: Hop[][], account: Address, hypeBalance: bigint) {
  const max = (1n << 255n);
  const send = hypeBalance > 0n ? hypeBalance - 10n ** 15n : 0n;
  const { result } = await pub.simulateContract({
    account, address: ZAP, abi: ZAP_ABI, functionName: "zapIn", value: send,
    args: [{ composite, shares, routes: routes.map(poolKeys), maxSpend: routes.map(() => max), to: account, deadline: max }],
  });
  return result;
}
export function encodeZap(composite: Address, shares: bigint, routes: Hop[][], maxSpend: bigint[], to: Address, deadline: bigint) {
  return encodeFunctionData({ abi: ZAP_ABI, functionName: "zapIn", args: [{ composite, shares, routes: routes.map(poolKeys), maxSpend, to, deadline }] });
}

/**
 * Bounds for a zap buy from its quote. Tokens that some claim leg pays its rewards in grow between the quote and the
 * send (the zap harvests first), so they get a wide bound; it costs nothing, since what isn't spent comes back.
 */
export function zapBounds(spent: readonly bigint[], assets: string[], rewardAssets: string[], slipBps = 200n) {
  const rw = new Set(rewardAssets.map(lc));
  return spent.map((x, i) => (rw.has(lc(assets[i])) || lc(assets[i]) === lc(WHYPE) ? x * 3n + 10n ** 13n : (x * (10_000n + slipBps)) / 10_000n + 1n));
}
