// The small things on the HUD for the composites update: the museum's own index ticker, the basket, shopping mode,
// and the toasts (a re-rank, a grab, a launch).
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { liveValue } from "../idx/idx";
import { pct, usd, WING_NAMES } from "../data";
import { getState, setOnMoves, setState, toast, useStore } from "../store";
import { addToCart, inCart, loadIntel } from "../cart/cart";
import { reducedMotion } from "../scene/quality";

const ease = [0.16, 1, 0.3, 1] as const;
const WING_OF_INDEX: Record<string, string> = { hall: "vault", east: "east", west: "west", ne: "ne", nw: "nw", rotunda: "museum", vestibule: "museum" };

/** The index of the room you are standing in (the Museum index in the rotunda), live. Click for the chart. */
export function IndexChip() {
  const idx = useStore((s) => s.idx);
  const room = useStore((s) => s.room);
  const updatedAt = useStore((s) => s.updatedAt);
  const key = WING_OF_INDEX[room] ?? "museum";
  const ix = idx?.indexes[key] ?? idx?.indexes.museum;
  const v = useMemo(() => (ix && idx ? liveValue(ix, idx.indexes) : 0), [ix, idx, updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ix) return null;
  return (
    <button className="ix-chip" onClick={() => setState({ indexPanel: ix.w })} aria-label={`${ix.name} index, ${usd(v)} a share. Open the chart`}>
      <span className="ix-chip-sym mono">${ix.symbol}</span>
      <AnimatePresence mode="wait" initial={false}>
        <motion.b key={v.toFixed(4)} className="mono" initial={reducedMotion ? false : { opacity: 0.2, y: -4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, ease }}>{usd(v, 2)}</motion.b>
      </AnimatePresence>
      {ix.ch24 !== null && <small className={"mono " + (ix.ch24 >= 0 ? "pos" : "neg")}>{pct(ix.ch24, 1)}</small>}
    </button>
  );
}

export function BasketButton() {
  const n = useStore((s) => s.cart.length);
  return (
    <button className={"btn-ghost basket-btn" + (n ? " has" : "")} onClick={() => { loadIntel(); setState({ checkout: true }); }} aria-label={`Your basket, ${n} tokens`}>
      <svg width="16" height="14" viewBox="0 0 16 14" aria-hidden><path d="M1 3h14l-1.6 8.2a1.6 1.6 0 0 1-1.6 1.3H4.2a1.6 1.6 0 0 1-1.6-1.3L1 3zM5 3l2-2.2M11 3L9 .8" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" /></svg>
      Basket
      <AnimatePresence initial={false}>
        {n > 0 && <motion.span key={n} className="basket-n mono" initial={reducedMotion ? false : { scale: 1.6 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 500, damping: 18 }}>{n}</motion.span>}
      </AnimatePresence>
    </button>
  );
}

export function ShopButton() {
  const shop = useStore((s) => s.shop);
  const entered = useStore((s) => s.entered);
  useEffect(() => { if (entered && new URLSearchParams(location.search).has("shop")) setState({ shop: true }); }, [entered]);
  return (
    <button className={"btn-ghost shop-btn" + (shop ? " on" : "")} onClick={() => setState((s) => ({ shop: !s.shop, selected: null }))} aria-pressed={shop}>
      {shop ? "Exit shop" : "Shop"}
    </button>
  );
}

/** "Add to basket" for the exhibit you are looking at. */
export function AddToBasket({ address, wing }: { address: string; wing?: string }) {
  const has = useStore((s) => s.cart.some((c) => c.address === address));
  return (
    <button className={"btn-ghost add-btn" + (has ? " in" : "")} onClick={(e) => { if (has) { setState({ checkout: true }); return; } const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); dispatchEvent(new CustomEvent("museum:added", { detail: { address, x: r.left + r.width / 2, y: r.top } })); addToCart(address, wing); }}>
      {has ? "In your basket ✓" : "Add to basket"}
    </button>
  );
}
export { inCart };

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  // the museum re-ranked itself: say what moved
  useEffect(() => {
    setOnMoves((c) => {
      const name = (w?: string) => (w ? WING_NAMES[w] ?? w : "");
      const ins = c.moves.filter((m) => m.kind === "in"), outs = c.moves.filter((m) => m.kind === "out"), mv = c.moves.filter((m) => m.kind === "move");
      const parts = [
        ...ins.slice(0, 2).map((m) => `$${m.s} entered ${name(m.to)}`),
        ...mv.slice(0, 2).map((m) => `$${m.s} moved to ${name(m.to)}`),
        ...outs.slice(0, 1).map((m) => `$${m.s} left the top 50`),
      ];
      toast({ kicker: "The museum re-ranked", title: parts[0] ?? "New order on the walls", text: parts.slice(1).join(" · ") || "Wing indexes rebalanced to their new members." }, 9000);
    });
  }, []);
  return (
    <div className="toasts" aria-live="polite">
      <AnimatePresence initial={false}>
        {toasts.map((t) => (
          <motion.div key={t.id} className="toast" layout={!reducedMotion} initial={{ opacity: 0, y: -12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.4, ease }}>
            <span className="label">{t.kicker}</span>
            <b>{t.title}</b>
            {t.text && <small>{t.text}</small>}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

/** Shopping mode: what E does here, and a big Grab button on touch screens. */
export function ShopPrompt() {
  const p = useStore((s) => s.shopPrompt);
  const shop = useStore((s) => s.shop);
  const touch = typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches;
  if (!shop) return null;
  const act = () => {
    if (p?.kind === "grab" && p.address) dispatchEvent(new CustomEvent("museum:grab", { detail: p.address }));
    if (p?.kind === "desk") setState({ checkout: true });
  };
  return (
    <AnimatePresence>
      {p && (
        <motion.div key={p.label} className={"shop-prompt " + p.kind} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} transition={{ duration: 0.25, ease }}>
          {(p.kind === "grab" || p.kind === "desk") ? (
            <>
            <button onClick={act} className="shop-act">
              {!touch && <kbd className="mono">E</kbd>}
              <span>{p.label}</span>
            </button>
            {p.kind === "grab" && p.address && (
              <button className="shop-act alt" onClick={() => setState({ trade: { address: p.address!, side: "buy" } })}>
                {!touch && <kbd className="mono">T</kbd>}
                <span>Trade</span>
              </button>
            )}
            </>
          ) : <span className="shop-busy mono">{p.label}</span>}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/**
 * The cart bar, the way quick-commerce apps do it: always at the bottom while the basket has something in it, the last
 * few tokens stacked on the left, a running count, and one button to the checkout. A token you add flies into it.
 */
export function CartBar() {
  const cart = useStore((s) => s.cart);
  const tokens = useStore((s) => s.tokens);
  const open = useStore((s) => s.checkout);
  const entered = useStore((s) => s.entered);
  const [fly, setFly] = useState<{ id: number; img?: string; x: number; y: number } | null>(null);
  const [last, setLast] = useState<string | null>(null);
  const [bump, setBump] = useState(0);
  const prev = useRef(cart.length);
  const from = useRef<{ x: number; y: number; at: number } | null>(null);
  const stack = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const ev = (e: Event) => { const d = (e as CustomEvent).detail as { x: number; y: number }; from.current = { x: d.x, y: d.y, at: Date.now() }; };
    addEventListener("museum:added", ev);
    return () => removeEventListener("museum:added", ev);
  }, []);
  useEffect(() => {
    if (cart.length > prev.current) {
      const a = cart[cart.length - 1].address;
      const f = from.current && Date.now() - from.current.at < 800 ? from.current : { x: innerWidth / 2, y: innerHeight * 0.55 };
      setFly({ id: Date.now(), img: tokens[a]?.imageUrl, x: f.x, y: f.y });
      setLast(tokens[a]?.symbol ?? null);
      const t = setTimeout(() => { setBump((b) => b + 1); setFly(null); }, reducedMotion ? 0 : 650);
      const t2 = setTimeout(() => setLast(null), 2600);
      prev.current = cart.length;
      return () => { clearTimeout(t); clearTimeout(t2); };
    }
    prev.current = cart.length;
  }, [cart]); // eslint-disable-line react-hooks/exhaustive-deps
  const show = entered && cart.length > 0 && !open;
  useEffect(() => { document.body.classList.toggle("has-cartbar", show); }, [show]);
  const items = cart.slice(-3).reverse();
  const r = stack.current?.getBoundingClientRect();
  return (
    <>
      <AnimatePresence>
        {show && (
          <motion.div key="cb" className="cartbar" initial={{ y: 90, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 90, opacity: 0 }} transition={{ type: "spring", stiffness: 380, damping: 32 }}>
            <motion.button key={bump} className="cartbar-in" onClick={() => { loadIntel(); setState({ checkout: true }); }}
              animate={bump && !reducedMotion ? { scale: [1, 1.035, 1] } : undefined} transition={{ duration: 0.35, ease }}>
              <span className="cartbar-stack" ref={stack} aria-hidden>
                {items.map((c, i) => <img key={c.address} src={tokens[c.address]?.imageUrl ?? "/mark-light.svg"} alt="" style={{ zIndex: 3 - i }} />)}
              </span>
              <span className="cartbar-text">
                <b>{cart.length} {cart.length === 1 ? "token" : "tokens"}<i className="mono">{cart.length}/16</i></b>
                <AnimatePresence mode="wait" initial={false}>
                  <motion.small key={last ?? "rest"} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.25 }}>
                    {last ? <><span className="pos">+</span> ${last} added</> : "Ready to check out"}
                  </motion.small>
                </AnimatePresence>
              </span>
              <span className="cartbar-go">View basket <svg width="8" height="12" viewBox="0 0 8 12" aria-hidden><path d="M1.5 1l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg></span>
            </motion.button>
          </motion.div>
        )}
      </AnimatePresence>
      {fly && show && (
        <motion.img key={fly.id} className="cartbar-fly" src={fly.img ?? "/mark-light.svg"} alt=""
          initial={{ x: fly.x - 28, y: fly.y - 28, scale: 1.3, opacity: 1 }}
          animate={{ x: (r ? r.left : innerWidth / 2 - 200) - 4, y: (r ? r.top : innerHeight - 70) - 4, scale: 0.6, opacity: 0.9 }}
          transition={{ duration: reducedMotion ? 0 : 0.62, ease: [0.5, 0, 0.2, 1] }} />
      )}
    </>
  );
}
