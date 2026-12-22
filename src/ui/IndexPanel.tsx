// Every wing is an index: its priced exhibits as one basket, worth so much a share. This panel is the wing's ticker:
// the live value, the main chart (refreshing), what it holds, and two things to do with it: put the whole wing in your
// basket, or launch it as a real composite from your own wallet.
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { INDEX_ORDER, fetchSeries, liveValue, type IndexNow, type Series } from "../idx/idx";
import { pct, usd, usdShort } from "../data";
import { setState, toast, useStore } from "../store";
import { addWing, clearCart, setCart } from "../cart/cart";
import { IndexChart, Spark } from "./IndexChart";
import { reducedMotion } from "../scene/quality";

const ease = [0.16, 1, 0.3, 1] as const;
const LINES: Record<string, string> = {
  museum: "A composite of composites: one share holds an equal slice of every wing’s index, MONTRA’s rotunda included.",
  vault: "Ranks two to eleven, the ten biggest tokens after MONTRA, in one basket.",
  east: "Perps, markets and liquidity desks: the Trading Floor as one basket.",
  west: "Agents, models and machines: the AI Wing as one basket.",
  ne: "Cats, birds, eggs and other legends: the Meme Wing as one basket.",
  nw: "Protocols, privacy and tools: the Builders’ Hall as one basket.",
  rotunda: "MONTRA alone: the house under the dome.",
};

export function IndexPanel() {
  const open = useStore((s) => s.indexPanel);
  return (
    <AnimatePresence>
      {open && (
        <motion.aside key="ix" className="panel ix-panel" role="dialog" aria-label="Wing indexes"
          initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 24 }} transition={{ duration: reducedMotion ? 0 : 0.45, ease }}>
          <button className="panel-close" onClick={() => setState({ indexPanel: null })} aria-label="Close">
            <svg width="12" height="12" viewBox="0 0 14 14" aria-hidden><path d="M1 1l12 12M13 1L1 13" stroke="currentColor" strokeWidth="1.5" /></svg>
          </button>
          <div className="panel-scroll"><Body w={open} /></div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}

function useTick(ms: number) {
  const [, set] = useState(0);
  useEffect(() => { const t = setInterval(() => set((x) => x + 1), ms); return () => clearInterval(t); }, [ms]);
}

function Body({ w }: { w: string }) {
  const idx = useStore((s) => s.idx);
  const updatedAt = useStore((s) => s.updatedAt);
  const coll = useStore((s) => s.collection);
  const [range, setRange] = useState("1d");
  const [series, setSeries] = useState<Series | null>(null);
  useTick(1000);
  const ix: IndexNow | undefined = idx?.indexes[w];
  // the main chart: refetched every minute, its last point is the live value
  useEffect(() => {
    let dead = false;
    const load = () => fetchSeries(w, range).then((s) => !dead && setSeries(s)).catch(() => {});
    setSeries(null);
    load();
    const t = setInterval(load, 60000);
    return () => { dead = true; clearInterval(t); };
  }, [w, range]);
  const live = useMemo(() => (ix && idx ? liveValue(ix, idx.indexes) : 0), [ix, idx, updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const first = series?.pts[0]?.[1];
  const chRange = first && live ? (live / first - 1) * 100 : null;
  if (!idx || !ix) return <p className="body">The index desk is opening. Values arrive in a moment.</p>;
  const nextIn = coll?.next ? Math.max(0, coll.next - Date.now()) : null;
  const members = [...ix.members].sort((a, b) => b.w - a.w);
  const launch = () => {
    const items = ix.members.map((m) => ({ address: m.a, wing: w, addedAt: Date.now() }));
    setCart(items);
    setState({ checkout: true, indexPanel: null, launchPreset: { name: ix.name.replace(/^The /, "") + " Index", symbol: ix.symbol } });
  };
  return (
    <>
      <nav className="ix-tabs" aria-label="Indexes">
        {INDEX_ORDER.filter((k) => idx.indexes[k]).map((k) => (
          <button key={k} className={k === w ? "on" : ""} onClick={() => setState({ indexPanel: k })}>{idx.indexes[k].symbol}</button>
        ))}
      </nav>
      <header className="ph">
        <div>
          <p className="label">{w === "museum" ? "Composite of composites" : "Wing index"}</p>
          <h2 className="ph-name">{ix.name}</h2>
          <p className="ph-tick mono">${ix.symbol} · {ix.members.length} {w === "museum" ? "wings" : ix.members.length === 1 ? "token" : "tokens"}</p>
        </div>
      </header>
      <section className="livebox">
        <p className="label">Value of one share</p>
        <div className="mono big ix-big"><Roll v={live} /></div>
        <p className="sub mono">
          {ix.ch24 !== null && <span className={ix.ch24 >= 0 ? "pos" : "neg"}>{pct(ix.ch24)} 24h</span>}
          {ix.ch7d !== null && <span className={ix.ch7d >= 0 ? "pos" : "neg"}>{pct(ix.ch7d)} 7d</span>}
          <span className="dim">started at $100.00</span>
        </p>
        <p className="body">{LINES[w]}</p>
      </section>
      <section className="chart">
        <div className="chart-head">
          <p className="label">{chRange !== null ? <span className={chRange >= 0 ? "pos" : "neg"}>{pct(chRange)}</span> : "Chart"} <span className="dim">· live</span></p>
          <div className="tabs" role="tablist">
            {["1d", "7d", "30d"].map((r) => <button key={r} className={r === range ? "on" : ""} onClick={() => setRange(r)} role="tab" aria-selected={r === range}>{r.toUpperCase()}</button>)}
          </div>
        </div>
        <IndexChart series={series} live={live} />
        <p className="fine">Dashed brass lines are rebalances: a re-rank moved a token in or out, and every member was reset to an equal share of the value at that moment. Between them the mix drifts with prices, as a composite’s does.{nextIn !== null && ` Next re-rank in ${Math.ceil(nextIn / 60000)} min.`}</p>
      </section>
      <section>
        <p className="label">What one share holds</p>
        <ul className="ix-members">
          {members.map((m) => (
            <li key={m.a}>
              {w === "museum" ? <span className="ix-dot mono">{m.s?.slice(0, 2)}</span> : <img src={m.img} alt="" width={26} height={26} loading="lazy" />}
              <span className="nm"><b>{w === "museum" ? m.n : "$" + m.s}</b><small className="mono">{w === "museum" ? usd(m.p) + " a share" : m.units < 1 ? m.units.toPrecision(3) : Math.round(m.units).toLocaleString("en-US")}</small></span>
              <span className="ix-bar"><i style={{ width: `${Math.min(100, m.w * 100 * (w === "museum" ? 4 : 3))}%` }} /></span>
              <span className="mono ix-w">{(m.w * 100).toFixed(1)}%</span>
              {w === "museum" ? <button className="ix-go" onClick={() => setState({ indexPanel: m.a })} aria-label={`Open ${m.n}`}>›</button> : <span className={"mono chg " + ((m.ch ?? 0) >= 0 ? "pos" : "neg")}>{m.ch !== undefined ? pct(m.ch, 1) : ""}</span>}
            </li>
          ))}
        </ul>
      </section>
      {w === "museum" ? (
        <section className="ix-do">
          <p className="body">To make the museum a real composite of composites, launch each wing first (from its tab), then a composite holding those wing composites. Or put the whole museum’s top picks in your basket from the wings.</p>
          <div className="ix-grid">
            {INDEX_ORDER.filter((k) => k !== "museum" && idx.indexes[k]).map((k) => <MiniIndex key={k} ix={idx.indexes[k]} all={idx.indexes} />)}
          </div>
        </section>
      ) : (
        <section className="ix-do">
          <button className="btn-gold" onClick={launch}>Launch this wing as a composite</button>
          <button className="btn-ghost" onClick={() => { const n = addWing(w); toast({ kicker: ix.name, title: n.length ? `${n.length} tokens into your basket` : "Already in your basket", text: n.length ? "Open the basket to weigh them." : undefined }); }}>Add the whole wing to my basket</button>
          <p className="fine">The museum launches nothing itself. Launching makes a real composite on Montra, signed by your wallet: you buy one share’s worth of the tokens (about {usdShort(10)} by default) and become its creator.</p>
        </section>
      )}
    </>
  );
}

function MiniIndex({ ix, all }: { ix: IndexNow; all: Record<string, IndexNow> }) {
  const v = liveValue(ix, all);
  return (
    <button className="ix-mini" onClick={() => setState({ indexPanel: ix.w })}>
      <span className="label">{ix.symbol}</span>
      <b className="mono">{usd(v)}</b>
      <Spark v={ix.spark} w={110} h={26} />
      {ix.ch24 !== null && <small className={"mono " + (ix.ch24 >= 0 ? "pos" : "neg")}>{pct(ix.ch24)}</small>}
    </button>
  );
}

/** Digits that roll when the value changes. */
export function Roll({ v }: { v: number }) {
  const s = usd(v, v >= 1000 ? 2 : v >= 1 ? 2 : 4);
  return (
    <span className="roll" aria-label={s}>
      {s.split("").map((c, i) => (
        <span key={i} className="roll-c" aria-hidden>
          {/[0-9]/.test(c) ? <motion.span key={c} initial={reducedMotion ? false : { y: "-60%", opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ duration: 0.35, ease }}>{c}</motion.span> : c}
        </span>
      ))}
    </span>
  );
}

export { clearCart };
