// The checkout desk: the basket as a recipe. Weigh every token, name it, set the price of a share; the advisor reads the
// basket as you go. Holder-paying tokens are flagged as claim legs on their own; anything the zap can't buy, anything
// without a price, and copycat addresses are called out. Then launch it from your own wallet.
import { AnimatePresence, motion } from "motion/react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { pct, usd, WING_NAMES } from "../data";
import { getState, setState, toast, useStore } from "../store";
import { addToCart, buildRecipe, clearCart, intel, loadIntel, removeFromCart, setCart, setWeight, weights, weightsByCap, MAX_ASSETS, type Recipe } from "../cart/cart";
import { analyse, readyMade, KIND_NAMES, kindOf, type Report } from "../cart/advisor";
import { reducedMotion } from "../scene/quality";

const Launch = lazy(() => import("./Launch"));
import { WalletButton } from "./WalletButton";
const ease = [0.16, 1, 0.3, 1] as const;

export function Checkout() {
  const open = useStore((s) => s.checkout);
  return (
    <AnimatePresence>
      {open && (
        <motion.div key="co" className="co-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reducedMotion ? 0 : 0.3 }}
          onPointerDown={(e) => { if (e.target === e.currentTarget) setState({ checkout: false }); }}>
          <motion.section className="co" role="dialog" aria-modal="true" aria-label="Your basket"
            initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 20, opacity: 0 }} transition={{ duration: reducedMotion ? 0 : 0.5, ease }}>
            <Body />
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Body() {
  const cart = useStore((s) => s.cart);
  const tokens = useStore((s) => s.tokens);
  const preset = useStore((s) => s.launchPreset);
  const [ready, setReady] = useState(!!intel());
  const [name, setName] = useState(preset?.name ?? "Museum Basket");
  const [symbol, setSymbol] = useState(preset?.symbol ?? "BASKET");
  const [share, setShare] = useState(10);
  const [launching, setLaunching] = useState(false);
  // the token data decides claim legs and routes: never launch without it
  const [failed, setFailed] = useState(false);
  useEffect(() => { loadIntel().then((j) => { if (j) setReady(true); else setFailed(true); }); }, []);
  useEffect(() => { if (preset) { setName(preset.name); setSymbol(preset.symbol); setState({ launchPreset: null }); } }, [preset]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setState({ checkout: false }); };
    addEventListener("keydown", k); return () => removeEventListener("keydown", k);
  }, []);
  const w = useMemo(() => weights(cart), [cart]);
  const priceOf = (a: string) => tokens[a]?.priceUsd || intel()?.tokens[a]?.d?.at(-1)?.[1] || 0;
  const recipe: Recipe = useMemo(() => buildRecipe(cart, w, share, priceOf), [cart, w, share, tokens, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  const report: Report = useMemo(() => analyse(cart, w), [cart, w, ready, tokens]); // eslint-disable-line react-hooks/exhaustive-deps
  const close = () => setState({ checkout: false });
  const symOk = /^[A-Z0-9]{2,11}$/.test(symbol);
  const right = useRef<HTMLDivElement>(null);
  const wallet = useStore((s) => s.wallet);

  const core = recipe.legs.filter((l) => !l.reward);
  const rewards = recipe.legs.filter((l) => l.reward);
  const claims = recipe.legs.filter((l) => l.claim).length;
  const mode = cart.some((c) => c.w !== undefined) ? "custom" : "equal";
  const canLaunch = recipe.ok && symOk && !!name.trim() && ready;
  const startLaunch = () => { setLaunching(true); setTimeout(() => right.current?.querySelector(".lx")?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" }), 120); };
  const logo = (a: string) => tokens[a]?.imageUrl ?? intel()?.tokens[a]?.img ?? "/mark-light.svg";

  return (
    <>
      <header className="ck-head">
        <div className="ck-head-l">
          <span className="ck-eyebrow mono">Checkout</span>
          <h2 className="ck-title">Your basket</h2>
          {cart.length > 0 && <span className="ck-count mono">{core.length} / {MAX_ASSETS}</span>}
        </div>
        <button className="ck-close" onClick={close} aria-label="Close the checkout">
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden><path d="M1.5 1.5l11 11M12.5 1.5l-11 11" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>
        </button>
      </header>
      <div className="co-grid ck-grid">
        <div className="co-left ck-left">
          <section className="ck-id" aria-label="Name your composite">
            <input className="ck-name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} aria-label="Name" placeholder="Name your composite" />
            <div className="ck-id-row">
              <label className="ck-sym"><span className="mono">$</span><input className="mono" value={symbol} maxLength={11} onChange={(e) => setSymbol(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} aria-invalid={!symOk} aria-label="Symbol" /></label>
              <div className="ck-seg" role="group" aria-label="Price of one share">
                <span className="ck-seg-k">Share price</span>
                {[1, 10, 100].map((v) => <button key={v} className={share === v ? "on" : ""} onClick={() => setShare(v)}>${v}</button>)}
                <span className={"ck-seg-in" + ([1, 10, 100].includes(share) ? "" : " on")}><i>$</i><input className="mono" type="number" min={1} max={1000} placeholder="other" value={[1, 10, 100].includes(share) ? "" : share} onChange={(e) => setShare(Math.max(1, Math.min(1000, Number(e.target.value) || 10)))} aria-label="Custom share price" /></span>
              </div>
            </div>
          </section>

          {cart.length === 0 ? (
            <div className="ck-empty">
              <p className="ck-empty-t">Nothing in your basket yet.</p>
              <p className="ck-empty-s">Push your trolley to an exhibit and press E, add a whole wing from its index board, or start from a curated basket below.</p>
            </div>
          ) : (
            <>
              <div className="ck-bar-head">
                <span className="ck-eyebrow mono">Allocation</span>
                <div className="ck-seg small" role="group" aria-label="Weighting">
                  <button className={mode === "equal" ? "on" : ""} onClick={() => setCart(cart.map((c) => ({ ...c, w: undefined })))}>Equal</button>
                  <button onClick={() => { const m = weightsByCap(cart); setCart(cart.map((c) => ({ ...c, w: +m[c.address].toFixed(1) }))); }}>By size</button>
                  <button className={mode === "custom" ? "on" : ""} disabled>Custom</button>
                </div>
              </div>
              <Mix legs={core} />
              <ul className="ck-rows">
                <AnimatePresence initial={false}>
                  {core.map((l) => (
                    <motion.li key={l.address} layout={!reducedMotion} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.28, ease }}>
                      <img className="ck-logo" src={logo(l.address)} alt="" width={36} height={36} loading="lazy" />
                      <div className="ck-who">
                        <div className="ck-who-1"><b>{tokens[l.address]?.name ?? l.symbol}</b><span className="mono">${l.symbol}</span></div>
                        <div className="ck-who-2">
                          <span>{KIND_NAMES[kindOf(l.address)] ?? ""}</span>
                          {l.claim && <span className="ck-claim">Collects rewards</span>}
                        </div>
                        {l.warnings.map((wn, i) => <div key={i} className={"ck-warn " + wn.kind}>{wn.text}</div>)}
                      </div>
                      <div className="ck-step" role="group" aria-label={`Weight of ${l.symbol}`}>
                        <button onClick={() => setWeight(l.address, Math.max(1, Math.round(l.weight) - 5))} aria-label={`Less ${l.symbol}`}>−</button>
                        <label><input className="mono" type="number" min={0.5} max={95} step={0.5} value={+l.weight.toFixed(1)} onChange={(e) => setWeight(l.address, Math.max(0.5, Math.min(95, Number(e.target.value) || 0.5)))} aria-label={`${l.symbol} percent`} /><i>%</i></label>
                        <button onClick={() => setWeight(l.address, Math.min(95, Math.round(l.weight) + 5))} aria-label={`More ${l.symbol}`}>+</button>
                      </div>
                      <span className="ck-val mono">{usd(l.usd, 2)}</span>
                      <button className="ck-del" onClick={() => removeFromCart(l.address)} aria-label={`Remove ${l.symbol}`}>
                        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden><path d="M2.5 3.5h9M5.5 3.5V2h3v1.5M3.5 3.5l.6 8.5h5.8l.6-8.5" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" /></svg>
                      </button>
                    </motion.li>
                  ))}
                </AnimatePresence>
              </ul>
              {rewards.length > 0 && (
                <p className="ck-rewards">
                  <span className="ck-rewards-logos">{rewards.map((r) => <img key={r.address} src={logo(r.address)} alt="" width={18} height={18} />)}</span>
                  Also held at the minimum to receive rewards: {rewards.map((r) => "$" + r.symbol).join(", ")}
                </p>
              )}
              <button className="ck-clear" onClick={() => { clearCart(); toast({ kicker: "Basket", title: "Emptied" }, 2000); }}>Empty basket</button>
            </>
          )}
          <ReadyMade has={cart.length > 0} ready={ready} />
        </div>

        <aside className="co-right ck-right" ref={right}>
          <section className="ck-sum" aria-label="Summary">
            <span className="ck-eyebrow mono">Summary</span>
            <dl>
              <div><dt>Tokens</dt><dd className="mono">{core.length}{rewards.length ? <span className="dim"> + {rewards.length} reward</span> : null}</dd></div>
              <div><dt>Collect holder rewards</dt><dd className="mono">{claims}</dd></div>
              <div><dt>Price of one share</dt><dd className="mono">{usd(recipe.shareUsd || share, 2)}</dd></div>
              <div><dt>You receive</dt><dd className="mono">0.999 share</dd></div>
            </dl>
            <div className="ck-total"><span>To launch</span><b className="mono">{usd(recipe.shareUsd || share, 2)}</b><small>paid in HYPE, one signature</small></div>
          </section>
          {cart.length > 0 && !launching && <Score report={report} ready={ready} />}
          {cart.length > 0 && !launching && <Advice report={report} />}
          {cart.length > 0 && !launching && <BacktestLine report={report} />}
          {!launching ? (
            <div className="ck-cta">
              {failed && <p className="ck-problems">Couldn’t load the token data the launch needs (routes and reward flags). Check your connection and reopen the basket.</p>}
              {!ready && !failed && cart.length > 0 && <p className="ck-fine">Loading token routes and reward flags…</p>}
              {recipe.problems.length > 0 && cart.length > 0 && <ul className="ck-problems">{recipe.problems.slice(0, 3).map((p, i) => <li key={i}>{p}</li>)}</ul>}
              <div className={"ck-cta-row" + (wallet ? "" : " two")}>
                {!wallet && <WalletButton big />}
                <button className="btn-gold ck-launch" disabled={!canLaunch} onClick={startLaunch}>Launch {symOk ? "$" + symbol : "composite"}</button>
              </div>
              <p className="ck-fine">HYPE in, composite out. One signature buys every token and creates it. The museum never holds your funds.</p>
            </div>
          ) : (
            <Suspense fallback={<p className="ck-fine">Opening your wallet…</p>}>
              <Launch recipe={recipe} name={name.trim()} symbol={symbol} onBack={() => setLaunching(false)} />
            </Suspense>
          )}
        </aside>
      </div>
      {cart.length > 0 && !launching && (
        <div className="co-mfoot">
          <span><b className="mono">{usd(recipe.shareUsd || share, 2)}</b><small>{core.length} tokens · score {ready ? report.score : "…"}</small></span>
          {!wallet && <span className="co-mfoot-wal"><WalletButton /></span>}
          <button className="btn-gold" disabled={!canLaunch} onClick={startLaunch}>Launch</button>
        </div>
      )}
    </>
  );
}

/** The allocation at a glance: one hairline bar, a segment per token sized by weight. */
function Mix({ legs }: { legs: Recipe["legs"] }) {
  const tones = ["#d6b26a", "#a8834a", "#e8d3a2", "#7f6236", "#c7a463", "#f0e2c0", "#94733f", "#b89150"];
  return (
    <div className="ck-mix" role="img" aria-label={legs.map((l) => `$${l.symbol} ${l.weight.toFixed(0)}%`).join(", ")}>
      {legs.map((l, i) => <motion.span key={l.address} layout={!reducedMotion} style={{ flexGrow: Math.max(0.4, l.weight), background: tones[i % tones.length] }} title={`$${l.symbol} ${l.weight.toFixed(1)}%`} />)}
    </div>
  );
}

const VERDICT = (n: number) => (n >= 80 ? "Well built" : n >= 65 ? "Solid" : n >= 45 ? "Needs balance" : "Risky");

function Score({ report, ready }: { report: Report; ready: boolean }) {
  const [open, setOpen] = useState(false);
  const col = report.score >= 65 ? "var(--pos)" : report.score >= 45 ? "var(--gold)" : "var(--neg)";
  return (
    <section className="ck-score" aria-label="Basket score">
      <div className="ck-score-top">
        <span className="ck-eyebrow mono">Basket score</span>
        <button className="ck-link" onClick={() => setOpen((x) => !x)} aria-expanded={open}>{open ? "Hide breakdown" : "Breakdown"}</button>
      </div>
      <div className="ck-score-n">
        <b className="mono">{ready ? report.score : "—"}</b><span className="mono">/100</span>
        <em style={{ color: col }}>{ready ? VERDICT(report.score) : ""}</em>
      </div>
      <div className="ck-meter"><motion.i animate={{ width: `${report.score}%` }} transition={{ duration: reducedMotion ? 0 : 0.7, ease }} style={{ background: col }} /></div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.ul className="ck-factors" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.3, ease }}>
            {report.factors.map((f) => (
              <li key={f.key}>
                <span className="ck-f-l">{f.label}</span>
                <span className="ck-f-v mono">{Math.round(f.score * 100)}</span>
                <span className="ck-f-d">{f.detail}</span>
              </li>
            ))}
          </motion.ul>
        )}
      </AnimatePresence>
    </section>
  );
}

const TONE_ICON: Record<string, string> = {
  good: "M3 7.5l2.6 2.6L11 4.5",
  warn: "M7 3.2v4.6M7 10.4v.2",
  bad: "M4 4l6 6M10 4l-6 6",
  info: "M7 6.4v4M7 3.6v.2",
};

function Advice({ report }: { report: Report }) {
  const tokens = useStore((s) => s.tokens);
  const sym = (a: string) => "$" + (tokens[a]?.symbol ?? intel()?.tokens[a]?.s ?? a.slice(0, 6));
  return (
    <section className="ck-notes" aria-live="polite" aria-label="Notes on your basket">
      <span className="ck-eyebrow mono">Notes</span>
      <ul>
        <AnimatePresence initial={false} mode="popLayout">
          {report.advice.map((a) => (
            <motion.li key={a.text} className={a.tone} layout={!reducedMotion} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.25, ease }}>
              <svg className="ck-ic" width="14" height="14" viewBox="0 0 14 14" aria-hidden><circle cx="7" cy="7" r="6.3" fill="none" stroke="currentColor" strokeWidth="1" opacity="0.55" /><path d={TONE_ICON[a.tone]} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
              <p>
                {a.text}
                {a.add && <button className="ck-link" onClick={() => addToCart(a.add!)}>Add {sym(a.add)} →</button>}
                {a.remove && <button className="ck-link" onClick={() => removeFromCart(a.remove!)}>Remove {sym(a.remove)}</button>}
              </p>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
    </section>
  );
}

function BacktestLine({ report }: { report: Report }) {
  const b = report.backtest;
  const [open, setOpen] = useState(false);
  if (!b) return null;
  return (
    <section className="ck-bt" aria-label="Past weeks">
      <div className="ck-score-top">
        <span className="ck-eyebrow mono">Past weeks · not a forecast</span>
        <button className="ck-link" onClick={() => setOpen((x) => !x)} aria-expanded={open}>{open ? "Hide method" : "Method"}</button>
      </div>
      <p className="ck-bt-l">This exact mix was up after {b.days} days in <b className="mono">{b.up} of {b.total}</b> past start days.</p>
      {open && (
        <p className="ck-fine">
          Daily closes from Montra since {new Date(b.from).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}. Bought at today’s weights on every day all tokens had a price, held {b.days} days. Windows overlap; fees, slippage and rewards left out. Median {pct(b.median * 100, 1)}, best {pct(b.best * 100, 1)}, worst {pct(b.worst * 100, 1)}.
        </p>
      )}
    </section>
  );
}

function ReadyMade({ has, ready }: { has: boolean; ready: boolean }) {
  // a basket in hand is never replaced by one tap: the first tap asks, right on the card
  const [ask, setAsk] = useState<string | null>(null);
  useEffect(() => { if (!ask) return; const t = setTimeout(() => setAsk(null), 4000); return () => clearTimeout(t); }, [ask]);
  if (!ready) return null;
  const list = readyMade();
  if (!list.length) return null;
  const use = (key: string, tokens: string[]) => {
    if (has && ask !== key) { setAsk(key); return; }
    setAsk(null);
    const s = getState();
    setCart(tokens.map((a) => ({ address: a, wing: s.placements.find((p) => p.address === a)?.wing, addedAt: Date.now() })));
    toast({ kicker: "Basket", title: list.find((b) => b.key === key)?.title ?? "Ready-made basket", text: `${tokens.length} tokens in. Tweak the weights below.` }, 3000);
  };
  const logo = (a: string) => getState().tokens[a]?.imageUrl ?? intel()?.tokens[a]?.img ?? "/mark-light.svg";
  return (
    <section className="ck-ready" aria-label="Curated baskets">
      <span className="ck-eyebrow mono">Start from a curated basket</span>
      <div className="ck-ready-row">
        {list.map((b) => (
          <button key={b.key} className={"ck-chip" + (ask === b.key ? " ask" : "")} onClick={() => use(b.key, b.tokens)} title={b.text}>
            <span className="ck-chip-logos" aria-hidden>{b.tokens.slice(0, 3).map((a) => <img key={a} src={logo(a)} alt="" width={20} height={20} />)}</span>
            <span className="ck-chip-t">{ask === b.key ? "Tap again to replace" : b.title}</span>
            <span className="ck-chip-n mono">{b.tokens.length}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

export { WING_NAMES };
