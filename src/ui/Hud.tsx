import { TipButton } from "./Tip";
import { BasketButton, IndexChip, ShopButton } from "./Desk";
import { WalletButton } from "./WalletButton";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { WING_NAMES } from "../data";
import { input } from "../scene/Player";
import { isTouch } from "../scene/quality";
import { setState, useStore } from "../store";

const ease = [0.16, 1, 0.3, 1] as const;

const ROOM_LINES: Record<string, string> = {
  vestibule: "Eight moments, from launch day to today.",
  rotunda: "MONTRA, under the oculus. The house itself.",
  hall: "Ranks two to eleven, under glass.",
  east: "Perps, markets, liquidity and the desks behind them.",
  west: "Agents, models and machines.",
  ne: "Cats, birds, eggs and other legends.",
  nw: "Protocols, privacy and the tools people build on.",
};

export function Hud() {
  const entered = useStore((s) => s.entered);
  const room = useStore((s) => s.room);
  const updatedAt = useStore((s) => s.updatedAt);
  const fading = useStore((s) => s.fading);
  const catalogue = useStore((s) => s.catalogue);
  const selected = useStore((s) => s.selected);
  const [now, setNow] = useState(Date.now());
  const [hint, setHint] = useState(true);
  const [caption, setCaption] = useState<string | null>(null);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!entered) return;
    const t = setTimeout(() => setHint(false), 11000);
    return () => clearTimeout(t);
  }, [entered]);
  useEffect(() => {
    if (!entered) return;
    setCaption(room);
    const t = setTimeout(() => setCaption(null), 4200);
    return () => clearTimeout(t);
  }, [room, entered]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setState((s) => ({ directory: !s.directory }));
      }
      if (e.key === "Escape") setState((st) => (st.checkout ? {} : { directory: false, selected: null, indexPanel: null }));
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, []);
  if (!entered) return null;
  const secs = updatedAt ? Math.max(0, Math.round((now - updatedAt) / 1000)) : null;
  return (
    <>
      <div className={"fade" + (fading ? " on" : "")} aria-hidden />
      {!catalogue && (
        <header className="hud-top">
          <div className="hud-brand">
            <img src="/mark-light.svg" alt="" width={20} height={15} />
            <span className="wordmark sm">montra</span>
            <span className="hud-sep" />
            <AnimatePresence mode="wait">
              <motion.span key={room} className="hud-room" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.45, ease }}>
                {WING_NAMES[room] ?? ""}
              </motion.span>
            </AnimatePresence>
          </div>
          <nav className="hud-actions" aria-label="Museum">
            <span className="live mono" title="Numbers refresh every 15 seconds">
              <i />LIVE{secs !== null ? ` · ${secs}s` : ""}
            </span>
            <IndexChip />
            <button className="btn-ghost hide-sm" onClick={() => setState({ directory: true })}>
              Directory <kbd>{navigator.platform.includes("Mac") ? "⌘K" : "Ctrl K"}</kbd>
            </button>
            <button className="btn-ghost hide-xs" onClick={() => setState({ map: true })}>Map <kbd>M</kbd></button>
            <ShopButton />
            <BasketButton />
            <TipButton />
            <WalletButton />
          </nav>
        </header>
      )}
      {!catalogue && (
        <AnimatePresence>
          {caption && !selected && WING_NAMES[caption] && (
            <motion.div className="caption" key={caption} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.9, ease }}>
              <span className="mask">
                <motion.span className="caption-title" initial={{ y: "105%" }} animate={{ y: 0 }} transition={{ duration: 1, ease }}>
                  {WING_NAMES[caption]}
                </motion.span>
              </span>
              <span className="caption-line">{ROOM_LINES[caption]}</span>
            </motion.div>
          )}
        </AnimatePresence>
      )}
      {!catalogue && (
        <AnimatePresence>
          {hint && (
            <motion.p className="hint mono" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.8 }}>
              {isTouch ? "THUMB PAD TO WALK · DRAG TO LOOK · TAP GRAB AT AN EXHIBIT" : "W / S WALK · A / D TURN · SHIFT RUNS · E GRABS · CLICK THE FLOOR TO GO THERE"}
            </motion.p>
          )}
        </AnimatePresence>
      )}
      {isTouch && !catalogue && <ThumbPad />}
    </>
  );
}

function ThumbPad() {
  const base = useRef<HTMLDivElement>(null);
  const [k, setK] = useState({ x: 0, y: 0 });
  const id = useRef<number | null>(null);
  const move = (e: React.PointerEvent) => {
    if (id.current !== e.pointerId || !base.current) return;
    const r = base.current.getBoundingClientRect();
    let x = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
    let y = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
    const l = Math.hypot(x, y);
    if (l > 1) { x /= l; y /= l; }
    input.joy.x = x;
    input.joy.y = y;
    setK({ x, y });
  };
  const end = () => {
    id.current = null;
    input.joy.x = input.joy.y = 0;
    setK({ x: 0, y: 0 });
  };
  return (
    <div
      className="pad"
      ref={base}
      aria-label="Walk"
      onPointerDown={(e) => { id.current = e.pointerId; (e.target as HTMLElement).setPointerCapture(e.pointerId); move(e); }}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <i style={{ transform: `translate(${k.x * 34}px, ${k.y * 34}px)` }} />
    </div>
  );
}
