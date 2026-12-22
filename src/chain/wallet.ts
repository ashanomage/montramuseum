// The visitor's own wallet (browser wallets found by EIP-6963). Every transaction is built here and signed by the
// visitor in their wallet; the museum never holds funds or keys. Loaded only when someone opens the checkout's launch.
import { createPublicClient, createWalletClient, custom, defineChain, getAddress, http, parseEventLogs, type Address, type EIP1193Provider, type Hex } from "viem";
import { FACTORY, FACTORY_ABI } from "./seed";

export const elysium = defineChain({
  id: 99901,
  name: "Elysium",
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: { default: { http: [(import.meta.env.VITE_RPC as string | undefined) ?? "https://rpc.montramarkets.xyz"] } },
});
export const pub = createPublicClient({ chain: elysium, transport: http(undefined, { batch: { wait: 16 } }) });

export type WalletInfo = { id: string; name: string; icon: string; provider: EIP1193Provider };
export type Session = { address: Address; provider: EIP1193Provider; name: string };
const found = new Map<string, WalletInfo>();
if (typeof window !== "undefined") {
  window.addEventListener("eip6963:announceProvider", (e: Event) => {
    const d = (e as CustomEvent).detail as { info: { uuid: string; name: string; icon: string; rdns: string }; provider: EIP1193Provider };
    found.set(d.info.rdns || d.info.uuid, { id: d.info.rdns || d.info.uuid, name: d.info.name, icon: d.info.icon, provider: d.provider });
  });
  window.dispatchEvent(new Event("eip6963:requestProvider"));
}
export function wallets(): WalletInfo[] {
  const list = [...found.values()];
  const eth = (window as unknown as { ethereum?: EIP1193Provider }).ethereum;
  if (!list.length && eth) list.push({ id: "injected", name: "Browser wallet", icon: "", provider: eth });
  return list;
}
const KEY = "museum.wallet";

/** WalletConnect (Reown) project id: VITE_WC at build time, or "wc" in /museum/config.json. */
let wcProject: string | null = (import.meta.env.VITE_WC as string | undefined) ?? null;
export async function wcId() {
  if (wcProject) return wcProject;
  try { const j = await fetch("/museum/config.json", { cache: "no-store" }).then((r) => r.json()); if (typeof j.wc === "string" && /^[0-9a-f]{32}$/.test(j.wc)) wcProject = j.wc; } catch { /* none */ }
  return wcProject;
}
/** Phone wallets by QR code on a computer, or straight into the wallet app on a phone. Loaded only when picked. */
export async function walletConnect(): Promise<WalletInfo> {
  const id = await wcId();
  if (!id) throw new Error("WalletConnect is not set up yet.");
  const { EthereumProvider } = await import("@walletconnect/ethereum-provider");
  const provider = await EthereumProvider.init({
    projectId: id,
    optionalChains: [elysium.id],
    rpcMap: { [elysium.id]: elysium.rpcUrls.default.http[0] },
    showQrModal: true,
    qrModalOptions: { themeMode: "dark", themeVariables: { "--wcm-accent-color": "#d6b26a", "--wcm-background-color": "#0d0c0b", "--wcm-z-index": "90" } as never },
    metadata: { name: "The Montra Museum", description: "Walk the top 50 Montra tokens, fill a trolley, launch a composite.", url: location.origin, icons: [location.origin + "/mark-light.svg"] },
  });
  await provider.connect();
  return { id: "walletconnect", name: "WalletConnect", icon: "/walletconnect.svg", provider: provider as unknown as EIP1193Provider };
}
export async function connectWith(w: WalletInfo): Promise<Session> {
  const [a] = (await w.provider.request({ method: "eth_requestAccounts" })) as Address[];
  await ensureChain(w.provider);
  localStorage.setItem(KEY, w.id);
  return { address: getAddress(a), provider: w.provider, name: w.name };
}
export async function resume(): Promise<Session | null> {
  const id = localStorage.getItem(KEY); if (!id) return null;
  await new Promise((r) => setTimeout(r, 300));
  const w = wallets().find((x) => x.id === id); if (!w) return null;
  const [a] = (await w.provider.request({ method: "eth_accounts" })) as Address[];
  return a ? { address: getAddress(a), provider: w.provider, name: w.name } : null;
}
export function forget() { localStorage.removeItem(KEY); }

export async function ensureChain(p: EIP1193Provider) {
  const hex = ("0x" + elysium.id.toString(16)) as `0x${string}`;
  const cur = (await p.request({ method: "eth_chainId" })) as string;
  if (cur?.toLowerCase() === hex) return;
  try {
    await p.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] });
  } catch (err) {
    const code = (err as { code?: number; data?: { originalError?: { code?: number } } }).code ?? (err as { data?: { originalError?: { code?: number } } }).data?.originalError?.code;
    if (code !== 4902 && code !== -32603) throw err;
    await p.request({ method: "wallet_addEthereumChain", params: [{ chainId: hex, chainName: "Elysium", nativeCurrency: elysium.nativeCurrency, rpcUrls: [...elysium.rpcUrls.default.http], blockExplorerUrls: null }] } as never);
  }
}

export type Call = { to: Address; data: Hex; value?: bigint };
/** Simulate, send, wait. Throws a readable error. */
export async function send(s: Session, c: Call, onSent?: (hash: Hex) => void) {
  await ensureChain(s.provider);
  await pub.call({ account: s.address, to: c.to, data: c.data, value: c.value });
  const wc = createWalletClient({ chain: elysium, transport: custom(s.provider), account: s.address });
  const hash = await wc.sendTransaction({ to: c.to, data: c.data, value: c.value ?? 0n, chain: elysium });
  onSent?.(hash);
  const r = await pub.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error("The transaction reverted on chain. Nothing was spent but gas.");
  return r;
}

/** Several calls at once where the wallet can (EIP-5792), one after another where it can't. */
export async function sendMany(s: Session, calls: Call[], onStep?: (i: number) => void) {
  await ensureChain(s.provider);
  const hex = ("0x" + elysium.id.toString(16)) as Hex;
  try {
    const caps = (await s.provider.request({ method: "wallet_getCapabilities", params: [s.address, [hex]] } as never)) as Record<string, { atomic?: { status?: string } }>;
    const atomic = caps?.[hex]?.atomic?.status;
    if (calls.length > 1 && (atomic === "supported" || atomic === "ready")) {
      const res = (await s.provider.request({ method: "wallet_sendCalls", params: [{ version: "2.0.0", chainId: hex, from: s.address, atomicRequired: true, calls: calls.map((c) => ({ to: c.to, data: c.data, value: c.value ? ("0x" + c.value.toString(16)) as Hex : undefined })) }] } as never)) as { id: string } | string;
      const id = typeof res === "string" ? res : res.id;
      for (let i = 0; i < 120; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        const st = (await s.provider.request({ method: "wallet_getCallsStatus", params: [id] } as never)) as { status: number | string; receipts?: { status: string }[] };
        if (st.status === 200 || st.status === "CONFIRMED") { if (st.receipts?.some((r) => r.status !== "0x1" && r.status !== "success")) throw new Error("One of the calls reverted."); return; }
        if (typeof st.status === "number" && st.status >= 400) throw new Error("The wallet could not complete the batch.");
      }
      throw new Error("The batch is taking long; check your wallet.");
    }
  } catch (e) {
    if (/reject|denied|cancel/i.test(String((e as Error)?.message))) throw e;
    /* no batching here: fall through */
  }
  for (let i = 0; i < calls.length; i++) { onStep?.(i); await send(s, calls[i]); }
}

/** Can this wallet sign several calls at once, all or nothing, on this chain without changing the account? */
export async function canBatch(s: Session): Promise<boolean> {
  const hex = ("0x" + elysium.id.toString(16)) as Hex;
  try {
    const caps = (await Promise.race([
      s.provider.request({ method: "wallet_getCapabilities", params: [s.address, [hex]] } as never),
      new Promise((r) => setTimeout(() => r(null), 2500)),
    ])) as Record<string, { atomic?: { status?: string } }> | null;
    return caps?.[hex]?.atomic?.status === "supported";
  } catch { return false; }
}
type Log = { address: Address; topics: [Hex, ...Hex[]]; data: Hex };
/** Several calls, one signature (EIP-5792). Only after canBatch() said yes. Returns the logs. */
export async function sendBatch(s: Session, calls: Call[]): Promise<Log[]> {
  await ensureChain(s.provider);
  const hex = ("0x" + elysium.id.toString(16)) as Hex;
  const res = (await s.provider.request({ method: "wallet_sendCalls", params: [{ version: "2.0.0", chainId: hex, from: s.address, atomicRequired: true, calls: calls.map((c) => ({ to: c.to, data: c.data, value: c.value ? (("0x" + c.value.toString(16)) as Hex) : undefined })) }] } as never)) as { id: string } | string;
  const id = typeof res === "string" ? res : res.id;
  for (let i = 0; i < 120; i++) {
    await new Promise((r) => setTimeout(r, 1200));
    const st = (await s.provider.request({ method: "wallet_getCallsStatus", params: [id] } as never)) as { status: number | string; receipts?: { status: string; logs?: Log[] }[] };
    if (st.status === 200 || st.status === "CONFIRMED") {
      if (st.receipts?.some((r) => r.status !== "0x1" && r.status !== "success")) throw new Error("The transaction reverted on chain. Nothing was spent but gas.");
      return st.receipts?.flatMap((r) => r.logs ?? []) ?? [];
    }
    if (typeof st.status === "number" && st.status >= 400) throw new Error("The wallet could not complete it. Nothing was spent but gas.");
  }
  throw new Error("It is taking long; check your wallet.");
}

export function createdFrom(receipt: { logs: Log[] | Awaited<ReturnType<typeof send>>["logs"] }): Address | null {
  const own = (receipt.logs as Log[]).filter((l) => l.address.toLowerCase() === FACTORY.toLowerCase());
  const [made] = parseEventLogs({ abi: FACTORY_ABI, eventName: "CompositeCreated", logs: own as never });
  return (made?.args.composite as Address) ?? null;
}

export function readable(e: unknown): string {
  const m = (e as { shortMessage?: string; message?: string })?.shortMessage ?? (e as Error)?.message ?? String(e);
  if (/user rejected|denied|rejected the request|cancel/i.test(m)) return "You cancelled it in your wallet. Nothing was sent.";
  if (/insufficient funds/i.test(m)) return "Not enough HYPE in this wallet for that plus gas.";
  if (/Slipped|UnderMin|OverMax|TooLittle|V4TooLittleReceived|V4TooMuchRequested|Multicall3: call failed/i.test(m)) return "Prices moved past the limit, so it stopped and nothing changed. Try again for a fresh quote.";
  if (/Expired|DeadlinePassed/i.test(m)) return "The quote expired before it landed. Try again.";
  if (/BelowFloor/i.test(m)) return "One token is below the 1,000,000-unit floor for a share. Raise the price per share or that token's weight.";
  if (/RewardNotHeld/i.test(m)) return "A claim leg's reward token is missing from the recipe.";
  return m.length > 180 ? m.slice(0, 177) + "…" : m;
}
