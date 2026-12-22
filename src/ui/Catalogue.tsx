// The printed-catalogue version of the museum: the same fifty exhibits as a page, for phones that can't take the 3D,
// screen readers, and anyone who'd rather scroll.
import { motion } from "motion/react";
import { burnedPct, usdShort, pct, WING_NAMES } from "../data";
import { setState, useStore } from "../store";

const ORDER = ["rotunda", "vault", "east", "west", "ne", "nw"];

export function Catalogue() {
  const placements = useStore((s) => s.placements);
  const tokens = useStore((s) => s.tokens);
  const details = useStore((s) => s.details);
  const webgl = typeof document !== "undefined" && !!document.querySelector("canvas.stage, .stage canvas");
  return (
    <motion.main className="cat" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.5 }} aria-label="The catalogue">
      <header className="cat-head">
        <div>
          <p className="label">The Montra Museum</p>
          <h1 className="cat-title">The <em>catalogue</em></h1>
        </div>
        {webgl && <button className="btn-ghost" onClick={() => setState({ catalogue: false })}>Back to the museum</button>}
      </header>
      {ORDER.map((w) => {
        const ps = placements.filter((p) => p.wing === w).sort((a, b) => a.rank - b.rank);
        if (!ps.length) return null;
        return (
          <section key={w} className="cat-wing">
            <h2 className="cat-wing-title">{WING_NAMES[w]}</h2>
            <ul className="cat-grid">
              {ps.map((p) => {
                const t = tokens[p.address];
                if (!t) return null;
                const d = details[p.address];
                const up = t.change24hPct >= 0;
                return (
                  <li key={p.address}>
                    <button className="cat-card" onClick={() => setState({ selected: p.address, focus: p })}>
                      <span className="cat-top">
                        <img src={t.imageUrl} alt="" width={44} height={44} loading="lazy" />
                        <span className="mono label">No. {String(p.rank).padStart(2, "0")}</span>
                      </span>
                      <span className="cat-name">{t.name}</span>
                      <span className="mono dim">${t.symbol}</span>
                      {d?.description && <span className="cat-desc">{d.description.slice(0, 120)}{d.description.length > 120 ? "…" : ""}</span>}
                      <span className="cat-nums mono">
                        <span>{usdShort(t.marketCapUsd)}</span>
                        <span className={up ? "pos" : "neg"}>{pct(t.change24hPct, 1)}</span>
                        <span className="dim">{burnedPct(t).toFixed(2)}% burned</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </motion.main>
  );
}
