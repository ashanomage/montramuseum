// Launch a basket as a real Montra composite: HYPE in, composite out, one signature from the visitor's own wallet.
// Pressing Launch prices every token, builds the single transaction (chain/onetap.ts), simulates it, and opens the wallet.
// Loaded only when someone presses Launch, so viem never weighs on the museum itself.
import { useEffect, useRef, useState } from "react";
import { formatEther, type Address } from "viem";
import { canBatch, createdFrom, pub, readable, send, sendBatch, type Session } from "../chain/wallet";
import { getSession, refreshBalance } from "../chain/session";
import { WalletButton } from "./WalletButton";
import { COMPOSITE_ABI, encodeZap, quoteZap, WHYPE, zapBounds, type Hop } from "../chain/seed";
import { batchTap, buildTap, planTap, type TapLeg } from "../chain/onetap";
import { hypePrice, routeOf } from "../chain/routes";
import type { Recipe } from "../cart/cart";
import { usd } from "../data";
import { toast, useStore } from "../store";

type Step = "connect" | "price" | "sign" | "make" | "done";
const short = (a: string) => a.slice(0, 6) + "…" + a.slice(-4);
const SITE = "https://composites.montramarkets.xyz";
const GAS_ROOM = 2n * 10n ** 15n;
const hype = (x: bigint, n = 4) => (+formatEther(x)).toPrecision(n);

export default function Launch({ recipe, name, symbol, onBack }: { recipe: Recipe; name: string; symbol: string; onBack: () => void }) {
  const wallet = useStore((st) => st.wallet);
  const s: Session | null = wallet ? getSession() : null;
  const [step, setStep] = useState<Step>(wallet ? "price" : "connect");
  const [err, setErr] = useState<string | null>(null);
  const [plan, setPlan] = useState<{ legs: TapLeg[]; cost: bigint; value: bigint } | null>(null);
  const [hypeUsd, setHypeUsd] = useState(0);
  const [composite, setComposite] = useState<Address | null>(null);
  const [hops, setHops] = useState<(Hop[] | null)[]>([]);
  const running = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  // on a phone the summary sits under the basket: bring the progress, and then the result, into view
  useEffect(() => { box.current?.scrollIntoView({ block: step === "done" ? "start" : "center", behavior: "smooth" }); }, [step === "done"]); // eslint-disable-line react-hooks/exhaustive-deps
  const legs = recipe.sorted;

  const go = async () => {
    if (!s || running.current) return;
    running.current = true; setErr(null); setStep("price");
    try {
      const [h, px, batch, bal] = await Promise.all([Promise.all(legs.map((l) => routeOf(l.address))), hypePrice(), canBatch(s), pub.getBalance({ address: s.address })]);
      setHops(h); setHypeUsd(px);
      const missing = legs.filter((l, i) => !h[i]?.length && l.address.toLowerCase() !== WHYPE.toLowerCase());
      if (missing.length) throw new Error(`${missing.map((l) => "$" + l.symbol).join(", ")} can't be bought with HYPE yet (no pool path). Take ${missing.length > 1 ? "them" : "it"} out and launch again.`);
      const p = await planTap(pub, legs.map((l, i) => ({ address: l.address as Address, units: l.units, hops: h[i], usd: l.usd })));
      setPlan(p);
      if (bal < p.value + GAS_ROOM) throw new Error(`This needs about ${hype(p.value + GAS_ROOM)} HYPE in your wallet, gas included. It holds ${hype(bal, 3)}.`);
      const meta = { name, symbol, claimMask: recipe.claimMask }, deadline = BigInt(Math.floor(Date.now() / 1000) + 900);
      let made: Address | null;
      if (batch) {
        setStep("sign");
        made = createdFrom({ logs: await sendBatch(s, batchTap(s.address, meta, p.legs, p.value, deadline)) });
      } else {
        const tx = await buildTap(pub, s.address, meta, p.legs, p.value, deadline);
        setStep("sign");
        made = createdFrom(await send(s, tx, () => setStep("make")));
      }
      if (!made) throw new Error("It went through, but the receipt had no new composite in it. Check your wallet's history before trying again.");
      setComposite(made);
      try { const k = "museum.launched"; const prev = JSON.parse(localStorage.getItem(k) ?? "[]"); localStorage.setItem(k, JSON.stringify([...prev, { c: made, name, symbol, at: Date.now() }])); } catch { /* fine */ }
      setStep("done");
    } catch (e) { setErr(readable(e)); } finally { running.current = false; refreshBalance(); }
  };
  // one click: it runs as soon as there is a wallet, and waits only for the signature
  useEffect(() => {
    if (wallet && !composite) void go();
    else if (!wallet && step !== "done") { setStep("connect"); setPlan(null); }
  }, [wallet?.address]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows: [Step, string][] = [["price", "Price every token from its pools"], ["sign", "Sign once in your wallet"], ["make", `Buy ${legs.length} tokens and create $${symbol}`]];
  const at = rows.findIndex(([k]) => k === step);
  return (
    <div className="lx" ref={box}>
      {step === "connect" && (
        <div className="lx-body">
          <p className="body">Connect a wallet with HYPE in it. One signature buys every token and creates <b>${symbol}</b>.</p>
          <WalletButton big />
        </div>
      )}
      {at >= 0 && (
        <div className="lx-body">
          <ol className="lx-one">
            {rows.map(([k, l], i) => (
              <li key={k} className={err && i === at ? "bad" : i < at ? "done" : i === at ? "on" : ""}>
                <span className="lx-dot" aria-hidden>{i < at ? <svg width="10" height="10" viewBox="0 0 10 10"><path d="M1.5 5.2l2.4 2.4 4.6-5" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg> : null}</span>
                <span>{l}</span>
              </li>
            ))}
          </ol>
          {plan && (
            <div className="lx-pay">
              <span>You pay</span><b className="mono">{hype(plan.cost)} HYPE</b>
              <small>{hypeUsd ? `${usd(+formatEther(plan.cost) * hypeUsd, 2)}. ` : ""}Your wallet shows up to {hype(plan.value)} HYPE; what isn’t needed comes back in the same transaction.</small>
            </div>
          )}
          {err && <p className="lx-err" role="alert">{err}</p>}
          {err && <button className="btn-gold" onClick={go}>Try again</button>}
        </div>
      )}
      {step === "done" && composite && s && <Done c={composite} s={s} symbol={symbol} legs={legs.map((l) => l.address)} hops={hops} rewards={legs.filter((l) => l.reward || l.rewardFor.length).map((l) => l.address)} />}
      <div className="lx-foot">
        {s && <span className="fine mono">{s.name} · {short(s.address)}</span>}
        {step !== "done" && <button className="link" onClick={onBack} disabled={step === "make"}>Back to the basket</button>}
      </div>
    </div>
  );
}

function Done({ c, s, symbol, legs, hops, rewards }: { c: Address; s: Session; symbol: string; legs: string[]; hops: (Hop[] | null)[]; rewards: string[] }) {
  const [shares, setShares] = useState(1);
  const [quote, setQuote] = useState<readonly bigint[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [held, setHeld] = useState<bigint | null>(null);
  const routes = hops.map((h) => h ?? []);
  const refresh = () => pub.readContract({ address: c, abi: COMPOSITE_ABI, functionName: "balanceOf", args: [s.address] }).then(setHeld).catch(() => {});
  useEffect(() => { refresh(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const doQuote = async () => {
    setErr(null); setBusy("Asking the zap…");
    try { setQuote(await quoteZap(pub, c, BigInt(Math.round(shares * 1000)) * 10n ** 15n, routes, s.address, await pub.getBalance({ address: s.address }))); }
    catch (e) { setErr(readable(e)); } finally { setBusy(null); }
  };
  const buy = async () => {
    if (!quote) return;
    setErr(null); setBusy(`Buying ${shares} ${symbol}…`);
    try {
      const max = zapBounds(quote, legs, rewards);
      await send(s, { to: "0x8D92c4691A737840C7555Fc00FbbB84df5190490", data: encodeZap(c, BigInt(Math.round(shares * 1000)) * 10n ** 15n, routes, max, s.address, BigInt(Math.floor(Date.now() / 1000) + 600)), value: max.reduce((a, b) => a + b, 0n) });
      setQuote(null); refresh();
      toast({ kicker: "Bought", title: `${shares} ${symbol}`, text: "Minted through the zap." });
    } catch (e) { setErr(readable(e)); } finally { setBusy(null); }
  };
  const total = quote?.reduce((a, b) => a + b, 0n) ?? 0n;
  const tweet = `I just launched $${symbol} from the Montra Museum: a composite I picked up exhibit by exhibit. ${SITE}/c/${c}`;
  return (
    <div className="lx-body">
      <p className="label">Created</p>
      <p className="lx-addr mono">{c}</p>
      <p className="body">You hold {held !== null ? (+formatEther(held)).toFixed(3) : "…"} ${symbol}. It took one signature. Anyone can now mint it from HYPE, or open its pool on the composites site so it trades.</p>
      <div className="lx-row">
        <a className="btn-ghost" href={`${SITE}/c/${c}`} target="_blank" rel="noreferrer">Open on Composites</a>
        <a className="btn-ghost" href={`https://x.com/intent/tweet?text=${encodeURIComponent(tweet)}`} target="_blank" rel="noreferrer">Share on X</a>
      </div>
      <p className="label" style={{ marginTop: 18 }}>Buy more with HYPE</p>
      <div className="lx-row">
        <input className="mono lx-n" type="number" min={0.1} step={0.1} value={shares} onChange={(e) => { setShares(Math.max(0.001, Number(e.target.value) || 1)); setQuote(null); }} aria-label="Shares" />
        <span className="dim">shares</span>
        {!quote ? <button className="btn-ghost" onClick={doQuote} disabled={!!busy}>Get a price</button> : <button className="btn-gold" onClick={buy} disabled={!!busy}>Buy for ≈ {(+formatEther(total)).toPrecision(4)} HYPE</button>}
      </div>
      {busy && <p className="lx-busy mono" role="status"><i />{busy}</p>}
      {err && <p className="lx-err" role="alert">{err}</p>}
    </div>
  );
}
