// The museum directory (Cmd/Ctrl K): search all fifty, see where each one stands, go straight to it.
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { pct, usdShort, WING_NAMES } from "../data";
import { selectExhibit } from "../App";
import { setState, useStore } from "../store";
import { reducedMotion } from "../scene/quality";

const ease = [0.16, 1, 0.3, 1] as const;

export function Directory() {
  const open = useStore((s) => s.directory);
  const placements = useStore((s) => s.placements);
  const tokens = useStore((s) => s.tokens);
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useMemo(() => {
    const ps = placements.filter((p) => p.wing !== "daily").sort((a, b) => a.rank - b.rank);
    const daily = placements.find((p) => p.wing === "daily");
    const s = q.trim().toLowerCase();
    const all = daily ? [daily, ...ps] : ps;
    return all.filter((p) => {
      const t = tokens[p.address];
      if (!t) return false;
      return !s || t.name.toLowerCase().includes(s) || t.symbol.toLowerCase().includes(s) || (WING_NAMES[p.wing] ?? "").toLowerCase().includes(s);
    });
  }, [placements, tokens, q]);
  useEffect(() => {
    if (open) {
      setQ("");
      setI(0);
      setTimeout(() => input.current?.focus(), 30);
    }
  }, [open]);
  useEffect(() => setI(0), [q]);
  const go = (n: number) => {
    const p = list[n];
    if (!p) return;
    setState({ catalogue: false });
    selectExhibit(p.address, p.wing);
  };
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reducedMotion ? 0 : 0.25 }} onClick={() => setState({ directory: false })}>
          <motion.div
            className="dir"
            role="dialog"
            aria-label="Museum directory"
            initial={{ opacity: 0, y: 14, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: reducedMotion ? 0 : 0.4, ease }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="dir-head">
              <span className="label">Directory · {list.length} exhibits</span>
              <input
                ref={input}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Find a token, a ticker or a room"
                aria-label="Search the collection"
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") { e.preventDefault(); setI((x) => Math.min(list.length - 1, x + 1)); }
                  if (e.key === "ArrowUp") { e.preventDefault(); setI((x) => Math.max(0, x - 1)); }
                  if (e.key === "Enter") go(i);
                }}
              />
            </div>
            <ul className="dir-list" role="listbox" aria-label="Exhibits">
              {list.map((p, n) => {
                const t = tokens[p.address];
                const up = t.change24hPct >= 0;
                return (
                  <li key={p.address + p.wing} role="option" aria-selected={n === i} className={n === i ? "on" : ""} onMouseEnter={() => setI(n)} onClick={() => go(n)}>
                    <span className="mono rank">{p.wing === "daily" ? "★" : String(p.rank).padStart(2, "0")}</span>
                    <img src={t.imageUrl} alt="" width={28} height={28} loading="lazy" />
                    <span className="nm">
                      <b>{t.name}</b>
                      <small className="mono">${t.symbol} · {WING_NAMES[p.wing]}</small>
                    </span>
                    <span className="mono cap">{usdShort(t.marketCapUsd)}</span>
                    <span className={"mono chg " + (up ? "pos" : "neg")}>{pct(t.change24hPct, 1)}</span>
                  </li>
                );
              })}
              {!list.length && <li className="empty">Nothing on show by that name.</li>}
            </ul>
            <p className="dir-foot mono">↑ ↓ TO MOVE · ENTER TO GO · ESC TO CLOSE</p>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
