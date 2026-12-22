import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { IntroBackdrop, IntroTicker } from "./IntroBackdrop";
import { useStore, setState } from "../store";
import { reducedMotion } from "../scene/quality";

const ease = [0.16, 1, 0.3, 1] as const;
const STEPS = ["Unlocking the bronze doors", "Reading live market caps", "Polishing the marble", "Hanging fifty medallions", "Lighting the braziers", "Letting the moon in"];

export function Intro({ ready }: { ready: boolean }) {
  const entered = useStore((s) => s.entered);
  const progress = useStore((s) => s.loadProgress);
  const dataReady = useStore((s) => s.ready);
  const warm = useStore((s) => s.warm);
  const error = useStore((s) => s.error);
  const count = useStore((s) => s.placements.filter((p) => p.wing !== "daily").length);
  const can = ready && dataReady && warm;
  useEffect(() => {
    if (can && new URLSearchParams(location.search).has("enter")) setState({ entered: true });
  }, [can]);
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (can) return;
    const t = setInterval(() => setStep((x) => (x + 1) % STEPS.length), 1700);
    return () => clearInterval(t);
  }, [can]);
  const pct = Math.round(Math.min(progress, ready ? 100 : 96) * 0.55 + (dataReady ? 25 : 0) + (warm ? 20 : ready ? 8 : 0));
  return (
    <AnimatePresence>
      {!entered && (
        <motion.section className="intro" exit={{ opacity: 0 }} transition={{ duration: reducedMotion ? 0 : 1.1, ease }} aria-label="Welcome">
          <IntroBackdrop />
          <div className="intro-inner">
            <motion.div className="intro-mark" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.9, ease }}>
              <img src="/mark-light.svg" alt="" width={34} height={26} />
              <span className="wordmark">montra</span>
            </motion.div>
            <h1 className="intro-title">
              {["The Montra", "Museum."].map((l, i) => (
                <span className="mask" key={l}>
                  <motion.span initial={{ y: "105%" }} animate={{ y: 0 }} transition={{ duration: 1.1, delay: 0.15 + i * 0.14, ease }} className={i === 1 ? "accent" : ""}>
                    {l}
                  </motion.span>
                </span>
              ))}
            </h1>
            <motion.p className="intro-sub" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.7, duration: 0.8 }}>
              The top {count || 50} tokens on Montra, on show in marble and gold. Every number is live.
            </motion.p>
            <motion.div className="intro-actions" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.9, duration: 0.8, ease }}>
              {error ? (
                <p className="intro-error" role="alert">{error}</p>
              ) : (
                <>
                  <button className="btn-gold" disabled={!can} onPointerDown={(e) => { if (can && e.button === 0) setState({ entered: true }); }} onClick={() => can && setState({ entered: true })} autoFocus>
                    {can ? "Enter the museum" : "Opening the doors"}
                  </button>
                  <div className="intro-progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Loading">
                    <div className={"bar" + (can ? "" : " busy")}><i style={{ transform: `scaleX(${can ? 1 : pct / 100})` }} /></div>
                    <span className="mono">{can ? "READY" : `${pct}%`}</span>
                  </div>
                  <div className="intro-step mono" aria-live="polite">
                    <AnimatePresence mode="wait">
                      <motion.span key={can ? "ready" : step} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.35 }}>
                        {can ? "THE DOORS ARE OPEN" : STEPS[step].toUpperCase() + "…"}
                      </motion.span>
                    </AnimatePresence>
                  </div>
                </>
              )}
            </motion.div>
          </div>
          <IntroTicker />
        </motion.section>
      )}
    </AnimatePresence>
  );
}
