// Buy or sell the token in front of you, without leaving the museum. The visitor signs in their own wallet; the pools
// quote the exact amount. viem loads with the form, only when the panel first opens.
import { AnimatePresence, motion } from "motion/react";
import { lazy, Suspense, useEffect } from "react";
import { setState, getState, useStore } from "../store";
import { reducedMotion } from "../scene/quality";
import { pct, usdShort } from "../data";
const Form = lazy(() => import("./TradeForm"));
const ease = [0.16, 1, 0.3, 1] as const;

export function Trade() {
  const trade = useStore((s) => s.trade);
  const t = useStore((s) => (s.trade ? s.tokens[s.trade.address] : undefined));
  const close = () => setState({ trade: null });
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const s = getState();
      if (e.key === "Escape" && s.trade) { close(); return; }
      if (e.code !== "KeyT" || e.repeat || e.metaKey || e.ctrlKey || (e.target as HTMLElement)?.closest?.("input, textarea")) return;
      if (s.trade) { close(); return; }
      const a = s.shopPrompt?.kind === "grab" ? s.shopPrompt.address : s.selected;
      if (a && !s.checkout) setState({ trade: { address: a, side: "buy" } });
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, []);
  return (
    <AnimatePresence>
      {trade && t && (
        <motion.section key="trade" className="tr" role="dialog" aria-label={`Trade ${t.symbol}`} initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 16 }} transition={{ duration: reducedMotion ? 0 : 0.35, ease }}>
          <header className="tr-head">
            <img src={t.imageUrl} alt="" width={40} height={40} />
            <div><b>{t.name}</b><span className="mono">${t.symbol} · {usdShort(t.marketCapUsd)} <i className={(t.change24hPct ?? 0) >= 0 ? "pos" : "neg"}>{pct(t.change24hPct, 1)}</i></span></div>
            <button className="tr-x" onClick={close} aria-label="Close"><svg width="12" height="12" viewBox="0 0 14 14" aria-hidden><path d="M1 1l12 12M13 1L1 13" stroke="currentColor" strokeWidth="1.5" /></svg></button>
          </header>
          <Suspense fallback={<p className="ck-fine">Opening the pools…</p>}><Form key={trade.address} address={trade.address} side={trade.side} /></Suspense>
        </motion.section>
      )}
    </AnimatePresence>
  );
}
