// The Wishing Well: tipping as tossing a coin into the museum's moonlit well.
// Pick a bronze, silver or gold coin; copying the address or sending from a wallet tosses it in.
// Same wallets as Montra Fumbles.
import { useEffect, useRef, useState, type CSSProperties } from "react";

const EVM = "0xFa15283B60371F0Be5265Be7FE4798803b2Bb776";
const SOL = "5c6rkfYzzBt4h1wSef7UW7ThFnnPUTQmz6L6AJ6taeMw";
const BTC = "bc1qdpw585muz8q23jkn30rdg0kxlfdl9h4557m4u2";
type Chain = { id: string; name: string; sym: string; addr: string; cg: string; chainId?: number; rpc?: string; kind: "evm" | "sol" | "btc" };
const CHAINS: Chain[] = [
  { id: "hyper", name: "HyperEVM", sym: "HYPE", addr: EVM, cg: "hyperliquid", chainId: 999, rpc: "https://rpc.hyperliquid.xyz/evm", kind: "evm" },
  { id: "base", name: "Base", sym: "ETH", addr: EVM, cg: "ethereum", chainId: 8453, rpc: "https://mainnet.base.org", kind: "evm" },
  { id: "sol", name: "Solana", sym: "SOL", addr: SOL, cg: "solana", kind: "sol" },
  { id: "btc", name: "Bitcoin", sym: "BTC", addr: BTC, cg: "bitcoin", kind: "btc" },
];
type Coin = { usd: number; metal: string; wish: string; a: string; b: string; c: string };
const COINS: Coin[] = [
  { usd: 2, metal: "Bronze", wish: "A small wish", a: "#f3c9a0", b: "#b8743f", c: "#4a2810" },
  { usd: 5, metal: "Silver", wish: "A good wish", a: "#ffffff", b: "#b9c1cc", c: "#3c434d" },
  { usd: 25, metal: "Gold", wish: "A grand wish", a: "#fff3c4", b: "#d6b26a", c: "#5a3f12" },
];
const units = (a: number) => BigInt(Math.round(a * 1e9)) * 10n ** 9n;
const fmt = (a: number) => (a >= 1 ? a.toFixed(3) : a >= 0.01 ? a.toFixed(4) : a.toPrecision(3)).replace(/\.?0+$/, "");
const coinStyle = (k: Coin): CSSProperties => ({ ["--ca" as string]: k.a, ["--cb" as string]: k.b, ["--cc" as string]: k.c });

export function TipButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn-ghost tip-btn" onClick={() => setOpen(true)} aria-haspopup="dialog">
        <span className="coin coin-xs spin" style={coinStyle(COINS[2])} aria-hidden><img src="/mark-light.svg" alt="" /></span>
        Donate
      </button>
      {open && <Well onClose={() => setOpen(false)} />}
    </>
  );
}

function Well({ onClose }: { onClose: () => void }) {
  const [pick, setPick] = useState(1);
  const [cid, setCid] = useState("hyper");
  const [prices, setPrices] = useState<Record<string, number>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [toss, setToss] = useState(0); // bump to replay the toss
  const [falling, setFalling] = useState(false);
  const [wishes, setWishes] = useState(() => Number(localStorage.getItem("museum-wishes") || 0));
  const timer = useRef<number>(0);
  const k = COINS[pick];
  const c = CHAINS.find((x) => x.id === cid)!;
  const amt = prices[c.cg] ? k.usd / prices[c.cg] : null;
  const uri = c.kind === "evm" ? `ethereum:${c.addr}@${c.chainId}${amt ? `?value=${units(amt)}` : ""}`
    : c.kind === "sol" ? `solana:${c.addr}${amt ? `?amount=${fmt(amt)}` : ""}`
    : `bitcoin:${c.addr}${amt ? `?amount=${fmt(amt)}` : ""}`;
  const eth = (window as unknown as { ethereum?: { request: (a: { method: string; params?: unknown[] }) => Promise<any> } }).ethereum; // eslint-disable-line @typescript-eslint/no-explicit-any

  useEffect(() => {
    fetch("https://api.coingecko.com/api/v3/simple/price?ids=hyperliquid,solana,ethereum,bitcoin&vs_currencies=usd")
      .then((r) => r.json())
      .then((d) => setPrices(Object.fromEntries(Object.entries(d).map(([n, v]) => [n, (v as { usd: number }).usd]))))
      .catch(() => {});
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", esc);
    return () => { removeEventListener("keydown", esc); clearTimeout(timer.current); };
  }, [onClose]);

  const say = (s: string) => { setMsg(s); clearTimeout(timer.current); timer.current = window.setTimeout(() => setMsg(null), 3200); };
  const tossIt = (s: string) => {
    setToss((n) => n + 1);
    setFalling(true);
    setTimeout(() => setFalling(false), 1700);
    const w = wishes + 1;
    setWishes(w);
    localStorage.setItem("museum-wishes", String(w));
    setTimeout(() => say(s), 900);
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(c.addr); tossIt(`Wish made. ${c.name} address copied, send ${amt ? `${fmt(amt)} ${c.sym}` : `$${k.usd}`} to seal it.`); }
    catch { say("Couldn't copy. Long-press the address instead."); }
  };
  const send = async () => {
    if (!eth || !amt) return;
    try {
      const [from] = await eth.request({ method: "eth_requestAccounts" });
      const hex = "0x" + c.chainId!.toString(16);
      try { await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] }); }
      catch (err) {
        if ((err as { code?: number })?.code === 4902 && c.id === "hyper")
          await eth.request({ method: "wallet_addEthereumChain", params: [{ chainId: hex, chainName: "HyperEVM", nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 }, rpcUrls: [c.rpc], blockExplorerUrls: ["https://hyperevmscan.io"] }] });
        else throw err;
      }
      await eth.request({ method: "eth_sendTransaction", params: [{ from, to: c.addr, value: "0x" + units(amt).toString(16) }] });
      tossIt("Wish granted. The curator thanks you. ✦");
    } catch (err) {
      say((err as { code?: number })?.code === 4001 ? "Kept your coin. The well will wait." : "Wallet didn't go through. Copy the address instead.");
    }
  };

  return (
    <div className="tip-scrim" onClick={onClose}>
      <section className="tip" role="dialog" aria-modal="true" aria-labelledby="tip-h" onClick={(e) => e.stopPropagation()}>
        <button className="tip-x" onClick={onClose} aria-label="Close">×</button>

        {/* the well: the picked coin hovers over moonlit water; a toss drops it in */}
        <div className="well" aria-hidden>
          <div className="well-moon" />
          <div className="well-water">
            <i className="rip" /><i className="rip" style={{ animationDelay: "1.3s" }} /><i className="rip" style={{ animationDelay: "2.6s" }} />
            {toss > 0 && <span key={`s${toss}`} className="splash">{Array.from({ length: 14 }, (_, i) => <b key={i} style={{ ["--a" as string]: `${i * (360 / 14)}deg`, ["--d" as string]: `${40 + (i % 3) * 18}px` }} />)}</span>}
            {toss > 0 && <i key={`r${toss}`} className="rip big" />}
          </div>
          <div key={`c${toss}-${pick}-${falling}`} className={"coin coin-lg" + (falling ? " drop" : toss ? " hover rise" : " hover")} style={coinStyle(k)}>
            <img src="/mark-light.svg" alt="" />
          </div>
          {wishes > 0 && <p className="wishes">{wishes} {wishes === 1 ? "wish" : "wishes"} made from this device</p>}
        </div>

        <p className="label">The wishing well</p>
        <h2 id="tip-h">Toss a coin, <em>make a wish.</em></h2>
        <p className="tip-copy">The museum is free, has no ads and never closes. Every coin in the well keeps the lights on and the numbers live.</p>

        <div className="coins" role="radiogroup" aria-label="Coin">
          {COINS.map((x, i) => (
            <button key={x.metal} role="radio" aria-checked={pick === i} className={"pick" + (pick === i ? " on" : "")} onClick={() => setPick(i)}>
              <span className="coin coin-sm" style={coinStyle(x)} aria-hidden><img src="/mark-light.svg" alt="" /></span>
              <b>${x.usd}</b><span>{x.metal}</span><small>{x.wish}</small>
            </button>
          ))}
        </div>

        <div className="tip-chains" role="tablist" aria-label="Network">
          {CHAINS.map((x) => <button key={x.id} role="tab" aria-selected={cid === x.id} className={cid === x.id ? "on" : ""} onClick={() => setCid(x.id)}>{x.name}</button>)}
        </div>
        <p className="tip-amt">{amt ? <>{fmt(amt)} <span>{c.sym}</span></> : <>${k.usd} <span>in {c.sym}</span></>}</p>
        <button className="tip-addr" onClick={copy} aria-label={`Copy ${c.name} address and toss the coin`}><code>{c.addr}</code><span>Copy &amp; toss</span></button>
        <div className="tip-actions">
          {c.kind === "evm" && eth ? <button className="btn-gold" onClick={send} disabled={!amt}>Toss from wallet</button> : null}
          <a className="btn-ghost" href={uri} onClick={() => tossIt("Wish made. Finish it in your wallet.")}>Open in wallet app</a>
        </div>
        <p className="tip-fine" aria-live="polite">{msg ?? (c.kind === "evm" ? "One address for HyperEVM and Base." : "Any wallet works.")}</p>
      </section>
    </div>
  );
}
