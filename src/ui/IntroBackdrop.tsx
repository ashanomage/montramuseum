// The intro's living backdrop: the museum's temple front drawn in fine gold line (it draws itself in, then a slow
// band of light keeps sweeping across the columns), embers rising from below, and a ticker tape of the real top-50
// tokens along the foot. Canvas 2D, no libraries; stills when the visitor prefers reduced motion.
import { useEffect, useRef } from "react";
import { reducedMotion } from "../scene/quality";
import { usdShort } from "../data";
import { useStore } from "../store";

export function IntroBackdrop() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current!;
    const c = cv.getContext("2d")!;
    let raf = 0;
    let W = 0, H = 0, dpr = 1;
    const resize = () => {
      dpr = Math.min(2, devicePixelRatio || 1);
      W = cv.clientWidth;
      H = cv.clientHeight;
      cv.width = W * dpr;
      cv.height = H * dpr;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    addEventListener("resize", resize);
    const embers = Array.from({ length: 90 }, () => ({ x: Math.random(), y: Math.random(), s: 0.4 + Math.random() * 1.6, v: 0.015 + Math.random() * 0.04, p: Math.random() * 6.28 }));
    const t0 = performance.now();

    const temple = (t: number) => {
      // geometry in a unit box, placed on the right (desktop) or behind the title (phones)
      const wide = W > H;
      const bw = wide ? Math.min(W * 0.46, H * 0.95) : W * 0.92;
      const bh = bw * 0.78;
      const ox = wide ? W * 0.98 - bw : (W - bw) / 2;
      const oy = wide ? H * 0.52 - bh / 2 : H * 0.06;
      const X = (u: number) => ox + u * bw, Y = (v: number) => oy + v * bh;
      const segs: [number, number, number, number][] = [];
      // pediment
      segs.push([0.04, 0.22, 0.5, 0.02], [0.5, 0.02, 0.96, 0.22], [0.04, 0.22, 0.96, 0.22]);
      segs.push([0.02, 0.27, 0.98, 0.27], [0.02, 0.22, 0.02, 0.27], [0.98, 0.22, 0.98, 0.27]);
      // columns
      const n = 8;
      for (let i = 0; i < n; i++) {
        const cx = 0.09 + (i * 0.82) / (n - 1);
        segs.push([cx - 0.028, 0.29, cx - 0.028, 0.86], [cx + 0.028, 0.29, cx + 0.028, 0.86]);
        segs.push([cx - 0.04, 0.27, cx + 0.04, 0.27 + 0.0001], [cx - 0.04, 0.88, cx + 0.04, 0.88]);
        for (const f of [-0.012, 0, 0.012]) segs.push([cx + f, 0.31, cx + f, 0.84]);
      }
      // steps
      segs.push([0.0, 0.9, 1.0, 0.9], [-0.03, 0.94, 1.03, 0.94], [-0.06, 0.98, 1.06, 0.98]);
      const drawIn = reducedMotion ? 1 : Math.min(1, t / 2.6);
      const sweep = ((t * 0.12) % 1.6) - 0.3;   // band of light moving left to right
      c.lineCap = "round";
      segs.forEach((s, i) => {
        const k = Math.max(0, Math.min(1, (drawIn - (i / segs.length) * 0.6) / 0.4));
        if (k <= 0) return;
        const mx = (s[0] + s[2]) / 2;
        const lit = Math.exp(-(((mx - sweep) / 0.12) ** 2));
        c.strokeStyle = `rgba(214,178,106,${0.10 + 0.32 * lit})`;
        c.lineWidth = 1 + lit * 0.6;
        c.beginPath();
        c.moveTo(X(s[0]), Y(s[1]));
        c.lineTo(X(s[0] + (s[2] - s[0]) * k), Y(s[1] + (s[3] - s[1]) * k));
        c.stroke();
      });
      // the mark in the pediment
      c.fillStyle = `rgba(214,178,106,${0.18 * drawIn})`;
      c.beginPath();
      c.arc(X(0.5), Y(0.15), bw * 0.028, 0, Math.PI * 2);
      c.fill();
    };

    const frame = () => {
      const t = (performance.now() - t0) / 1000;
      c.clearRect(0, 0, W, H);
      const g = c.createRadialGradient(W * 0.7, H * 1.05, 10, W * 0.7, H * 1.05, Math.max(W, H) * 0.9);
      g.addColorStop(0, "rgba(120,72,28,0.30)");
      g.addColorStop(0.45, "rgba(40,24,10,0.18)");
      g.addColorStop(1, "rgba(5,5,5,0)");
      c.fillStyle = g;
      c.fillRect(0, 0, W, H);
      temple(t);
      for (const e of embers) {
        if (!reducedMotion) e.y -= e.v * 0.016;
        if (e.y < -0.05) { e.y = 1.05; e.x = Math.random(); }
        const x = (e.x + Math.sin(t * 0.3 + e.p) * 0.01) * W, y = e.y * H;
        const a = (0.25 + 0.5 * Math.abs(Math.sin(t * 0.8 + e.p))) * Math.min(1, (1 - e.y) * 3) * 0.7;
        c.fillStyle = `rgba(241,194,125,${a})`;
        c.beginPath();
        c.arc(x, y, e.s, 0, Math.PI * 2);
        c.fill();
      }
      if (!reducedMotion) raf = requestAnimationFrame(frame);
    };
    frame();
    return () => { cancelAnimationFrame(raf); removeEventListener("resize", resize); };
  }, []);
  return <canvas ref={ref} className="intro-canvas" aria-hidden />;
}

/** The live tape: every token in the museum, scrolling. */
export function IntroTicker() {
  const order = useStore((s) => s.order);
  const tokens = useStore((s) => s.tokens);
  if (!order.length) return null;
  const items = order.slice(0, 50).map((a) => tokens[a]).filter(Boolean);
  const row = items.map((t) => (
    <span className="tk" key={t.address}>
      {t.imageUrl && <img src={t.imageUrl} alt="" width={18} height={18} loading="lazy" />}
      <b>${t.symbol}</b>
      <span>{usdShort(t.marketCapUsd)}</span>
      <i className={t.change24hPct >= 0 ? "pos" : "neg"}>{t.change24hPct >= 0 ? "▲" : "▼"} {Math.abs(t.change24hPct).toFixed(1)}%</i>
    </span>
  ));
  return (
    <div className="ticker" aria-label="Live prices of the tokens on show">
      <div className="ticker-track">{row}{row}</div>
    </div>
  );
}
