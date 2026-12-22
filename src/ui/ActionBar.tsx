// When you step up to an exhibit, everything to read is on the wall in front of you. This bar only carries what a
// wall can't: links you can click.
import { AnimatePresence, motion } from "motion/react";
import { handle } from "../data";
import { setState, useStore } from "../store";
import { reducedMotion } from "../scene/quality";
import { AddToBasket } from "./Desk";

const ease = [0.16, 1, 0.3, 1] as const;

export function ActionBar() {
  const selected = useStore((s) => s.selected);
  const t = useStore((s) => (s.selected ? s.tokens[s.selected] : undefined));
  const d = useStore((s) => (s.selected ? s.details[s.selected] : undefined));
  const x = handle(d?.metadata?.twitter);
  const wing = useStore((s) => s.focus?.wing);
  return (
    <AnimatePresence>
      {selected && t && (
        <motion.nav
          key={selected}
          className="actions"
          aria-label={`${t.name} links`}
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 12 }}
          transition={{ duration: reducedMotion ? 0 : 0.5, ease }}
        >
          <span className="actions-name">
            <img src={t.imageUrl} alt="" width={28} height={28} />
            <b>{t.name}</b>
            <small className="mono">${t.symbol}</small>
          </span>
          <AddToBasket address={t.address} wing={wing} />
          <button className="btn-gold sm" onClick={() => setState({ trade: { address: t.address, side: "buy" } })}>Buy</button>
          <button className="btn-ghost" onClick={() => setState({ trade: { address: t.address, side: "sell" } })}>Sell</button>
          {d?.metadata?.twitter && <a className="btn-ghost" href={d.metadata.twitter} target="_blank" rel="noreferrer">{x ?? "X"}</a>}
          {d?.metadata?.website && <a className="btn-ghost" href={d.metadata.website} target="_blank" rel="noreferrer">Website</a>}
          {d?.metadata?.telegram && <a className="btn-ghost" href={d.metadata.telegram} target="_blank" rel="noreferrer">Telegram</a>}
          <button className="actions-close" onClick={() => setState({ selected: null })} aria-label="Step back">
            <svg width="12" height="12" viewBox="0 0 14 14" aria-hidden><path d="M1 1l12 12M13 1L1 13" stroke="currentColor" strokeWidth="1.5" /></svg>
          </button>
        </motion.nav>
      )}
    </AnimatePresence>
  );
}
