import { useEffect, useRef, useState } from "react";
import { formatEther, formatUnits, parseUnits, type Address } from "viem";
import { canBatch, pub, readable, send, sendBatch } from "../chain/wallet";
import { getSession, refreshBalance } from "../chain/session";
import { buyCall, floorOf, quoteBuy, quoteSell, sellCalls } from "../chain/trade";
import { ERC20, type Hop } from "../chain/seed";
import { hypePrice, routeOf } from "../chain/routes";
import { tradeUrl, usd } from "../data";
import { setState, toast, useStore } from "../store";
import { WalletButton } from "./WalletButton";

const GAS_ROOM = 2n * 10n ** 15n;
const parse = (v: string) => { try { return /^\d*\.?\d*$/.test(v) && v !== "" && v !== "." ? parseUnits(v as `${number}`, 18) : 0n; } catch { return 0n; } };
const show = (x: bigint) => { const n = +formatUnits(x, 18); return n === 0 ? "0" : n >= 1e9 ? (n / 1e9).toFixed(2) + "B" : n >= 1e6 ? (n / 1e6).toFixed(2) + "M" : n >= 1e4 ? Math.round(n).toLocaleString("en-US") : n >= 1 ? n.toLocaleString("en-US", { maximumFractionDigits: 3 }) : n.toPrecision(3); };

export default function TradeForm({ address, side: first }: { address: string; side: "buy" | "sell" }) {
  const token = address as Address;
  const t = useStore((s) => s.tokens[address]);
  const wallet = useStore((s) => s.wallet);
  const [side, setSide] = useState(first);
  const [amt, setAmt] = useState(first === "buy" ? "0.1" : "");
  const [slip, setSlip] = useState(100);
  const [hops, setHops] = useState<Hop[] | null | undefined>(undefined);
  const [px, setPx] = useState(0);
  const [bal, setBal] = useState<{ hype: bigint; token: bigint } | null>(null);
  const [q, setQ] = useState<{ out: bigint; impact: number } | null>(null);
  const [first1, setFirst1] = useState(0);          // permissions a first sale still needs, 0 when none
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ bad: boolean; text: string } | null>(null);
  const turn = useRef(0);
  const amount = parse(amt);

  const load = async () => {
    const s = getSession(); if (!s) { setBal(null); return; }
    const [h, b] = await Promise.all([pub.getBalance({ address: s.address }), pub.readContract({ address: token, abi: ERC20, functionName: "balanceOf", args: [s.address] })]);
    setBal({ hype: h, token: b });
  };
  useEffect(() => { routeOf(address).then(setHops); hypePrice().then(setPx); }, [address]);
  useEffect(() => { load().catch(() => {}); }, [wallet?.address]); // eslint-disable-line react-hooks/exhaustive-deps

  // the pools' own answer for this size, and again every 12 s while the panel is open
  useEffect(() => {
    if (!hops?.length || amount === 0n) { setQ(null); return; }
    const id = ++turn.current;
    const ask = async () => {
      try {
        const f = (x: bigint) => (side === "buy" ? quoteBuy(pub, hops, x) : quoteSell(pub, token, hops, x));
        const small = amount / 200n || 1n;
        const [out, ref] = await Promise.all([f(amount), f(small).catch(() => 0n)]);
        if (id !== turn.current) return;
        const even = Number(ref) * (Number(amount) / Number(small));
        setQ({ out, impact: even > 0 ? Math.max(0, 1 - Number(out) / even) : 0 });
        const s = getSession();
        if (side === "sell" && s) { const r = await sellCalls(pub, s.address, token, hops, amount, 0n, BigInt(Math.floor(Date.now() / 1000) + 900)); if (id === turn.current) setFirst1((await canBatch(s)) ? 0 : r.permits.length); } else setFirst1(0);
      } catch { if (id === turn.current) setQ(null); }
    };
    const w = setTimeout(ask, 260), i = setInterval(ask, 12000);
    return () => { clearTimeout(w); clearInterval(i); };
  }, [amt, side, hops, wallet?.address]); // eslint-disable-line react-hooks/exhaustive-deps

  const have = side === "buy" ? bal?.hype : bal?.token;
  const over = have !== undefined && (side === "buy" ? amount + GAS_ROOM > have : amount > have);
  const sym = t?.symbol ?? "token";
  const go = async () => {
    const s = getSession(); if (!s || !hops || amount === 0n) return;
    setMsg(null); setBusy("Getting a fresh price…");
    try {
      const dl = BigInt(Math.floor(Date.now() / 1000) + 900);
      const out = side === "buy" ? await quoteBuy(pub, hops, amount) : await quoteSell(pub, token, hops, amount);
      const min = floorOf(out, slip);
      if (side === "buy") {
        setBusy("Sign once in your wallet…");
        await send(s, buyCall(token, hops, amount, min, dl), () => setBusy("Buying…"));
      } else {
        const { permits, sale } = await sellCalls(pub, s.address, token, hops, amount, min, dl);
        if (permits.length && (await canBatch(s))) { setBusy("Sign once in your wallet…"); await sendBatch(s, [...permits, sale]); }
        else {
          for (let i = 0; i < permits.length; i++) { setBusy(`First sale of $${sym}: permission ${i + 1} of ${permits.length}…`); await send(s, permits[i]); }
          setBusy("Sign the sale in your wallet…"); await send(s, sale, () => setBusy("Selling…"));
        }
      }
      const text = side === "buy" ? `${show(out)} $${sym}` : `${(+formatEther(out)).toPrecision(4)} HYPE`;
      setMsg({ bad: false, text: `Done. You received about ${text}.` });
      toast({ kicker: side === "buy" ? "Bought" : "Sold", title: text }, 5000);
      if (side === "sell") setAmt("");
    } catch (e) { setMsg({ bad: true, text: readable(e) }); } finally { setBusy(null); load().catch(() => {}); refreshBalance(); }
  };
  const pick = (x: bigint) => setAmt(formatUnits(x, 18));
  const swap = (x: "buy" | "sell") => { if (x === side) return; setSide(x); setAmt(x === "buy" ? "0.1" : ""); setQ(null); setMsg(null); };
  const max = have === undefined ? 0n : side === "buy" ? (have > GAS_ROOM ? have - GAS_ROOM : 0n) : have;
  const inUsd = side === "buy" ? +formatEther(amount) * px : q ? +formatEther(q.out) * px : 0;

  return (
    <div className="tr-form">
      <div className="tr-seg" role="tablist">
        {(["buy", "sell"] as const).map((x) => <button key={x} role="tab" aria-selected={side === x} className={side === x ? "on" : ""} onClick={() => swap(x)} disabled={!!busy}>{x === "buy" ? "Buy" : "Sell"}</button>)}
      </div>
      <label className="tr-in">
        <span>{side === "buy" ? "You pay" : "You sell"}<em className="mono">{have !== undefined ? `Balance ${show(have)}` : ""}</em></span>
        <div><input className="mono" inputMode="decimal" placeholder="0" value={amt} onChange={(e) => setAmt(e.target.value.replace(",", "."))} aria-label={side === "buy" ? "HYPE to spend" : `${sym} to sell`} /><b>{side === "buy" ? "HYPE" : "$" + sym}</b></div>
      </label>
      <div className="tr-quick">
        {side === "buy" ? <>{["0.1", "0.5", "1"].map((x) => <button key={x} className={amt === x ? "on" : ""} onClick={() => setAmt(x)}>{x}</button>)}<button onClick={() => pick(max)} disabled={!max}>Max</button></>
          : [25n, 50n, 75n, 100n].map((p) => <button key={String(p)} disabled={!max} onClick={() => pick((max * p) / 100n)}>{p === 100n ? "All" : `${p}%`}</button>)}
      </div>
      <div className="tr-out">
        <span>You receive</span>
        <b className="mono">{q ? (side === "buy" ? show(q.out) : (+formatEther(q.out)).toPrecision(4)) : amount > 0n && hops !== null ? "…" : "0"} <i>{side === "buy" ? "$" + sym : "HYPE"}</i></b>
        {inUsd > 0 && <small className="mono">≈ {usd(inUsd, 2)}</small>}
      </div>
      <dl className="tr-facts">
        <div><dt>Price impact</dt><dd className={"mono" + ((q?.impact ?? 0) > 0.05 ? " neg" : "")}>{q ? (q.impact * 100).toFixed(2) + "%" : "–"}</dd></div>
        <div><dt>Least you’ll get</dt><dd className="mono">{q ? show(floorOf(q.out, slip)) : "–"}</dd></div>
        <div><dt>Slippage limit</dt><dd className="tr-slip">{[100, 300, 500].map((b) => <button key={b} className={slip === b ? "on" : ""} onClick={() => setSlip(b)}>{b / 100}%</button>)}</dd></div>
        <div><dt>Signatures</dt><dd className="mono">{first1 ? `${first1 + 1}, then 1 every time` : "1"}</dd></div>
      </dl>
      {hops === null && <p className="lx-err">There’s no pool path from HYPE to ${sym} here yet.</p>}
      {!wallet ? <WalletButton big /> : (
        <button className="btn-gold tr-go" disabled={!!busy || !q || over || amount === 0n} onClick={go}>
          {busy ? <><i className="tr-spin" />{busy}</> : over ? `Not enough ${side === "buy" ? "HYPE" : "$" + sym}` : `${side === "buy" ? "Buy" : "Sell"} $${sym}`}
        </button>
      )}
      {msg && <p className={msg.bad ? "lx-err" : "tr-ok"} role="status">{msg.text}</p>}
      <p className="ck-fine">{first1 ? `Your wallet asks permission the first time you sell a token. After that, selling $${sym} is one signature. ` : ""}Swapped in Montra’s own pools; their fees are already in the price you see. <a href={tradeUrl(address)} target="_blank" rel="noreferrer" onClick={() => setState({ trade: null })}>Open on Montra</a></p>
    </div>
  );
}
