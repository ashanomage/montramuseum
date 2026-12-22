// The visitor's wallet session, shared by the HUD button, the checkout and the launch steps. This file is tiny on
// purpose: viem and the wallet code (chain/wallet.ts) load only when someone actually connects.
import { getState, setState } from "../store";
import type { Session, WalletInfo } from "./wallet";

let session: Session | null = null;
export const getSession = () => session;
const mod = () => import("./wallet");

export async function listWallets(): Promise<WalletInfo[]> {
  const m = await mod();
  await new Promise((r) => setTimeout(r, 120));   // let EIP-6963 wallets announce themselves
  return m.wallets();
}

async function publish(s: Session | null) {
  session = s;
  if (!s) { setState({ wallet: null }); return; }
  setState({ wallet: { address: s.address, name: s.name, hype: getState().wallet?.address === s.address ? getState().wallet?.hype ?? null : null } });
  refreshBalance();
  const p = s.provider as unknown as { on?: (e: string, f: (x: unknown) => void) => void };
  p.on?.("accountsChanged", (accs) => {
    const a = (accs as string[])?.[0];
    if (!a) publish(null);
    else if (session && a.toLowerCase() !== session.address.toLowerCase()) mod().then((m) => m.resume()).then((x) => publish(x));
  });
}

export async function refreshBalance() {
  if (!session) return;
  try {
    const m = await mod();
    const b = await m.pub.getBalance({ address: session.address });
    setState((st) => (st.wallet ? { wallet: { ...st.wallet, hype: Number(b) / 1e18 } } : {}));
  } catch { /* RPC busy: keep the old figure */ }
}

export async function connect(w: WalletInfo) {
  const m = await mod();
  await publish(await m.connectWith(w));
  return session!;
}

export async function hasWalletConnect() { const m = await mod(); return !!(await m.wcId()); }
export async function connectWalletConnect() {
  const m = await mod();
  const w = await m.walletConnect();
  const [a] = (await w.provider.request({ method: "eth_accounts" })) as string[];
  await publish({ address: (await import("viem")).getAddress(a), provider: w.provider, name: "WalletConnect" });
  return session!;
}

/** Reconnect silently to the wallet used last time, if it still lets us. */
export async function tryResume() {
  if (session || !localStorage.getItem("museum.wallet")) return session;
  try { const m = await mod(); const s = await m.resume(); if (s) await publish(s); } catch { /* not now */ }
  return session;
}

export async function disconnect() {
  const m = await mod();
  m.forget();
  await publish(null);
}

/** Phones with no wallet in the browser: open the museum inside a wallet app's own browser instead. */
export function walletAppLinks() {
  const url = location.href.replace(/^https?:\/\//, "");
  return [
    { name: "MetaMask", href: `https://metamask.app.link/dapp/${url}` },
    { name: "Coinbase Wallet", href: `https://go.cb-w.com/dapp?cb_url=${encodeURIComponent(location.href)}` },
    { name: "Trust Wallet", href: `https://link.trustwallet.com/open_url?coin_id=60&url=${encodeURIComponent(location.href)}` },
  ];
}
