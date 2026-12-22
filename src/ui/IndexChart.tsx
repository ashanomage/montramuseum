// A wing index's main chart: one gold line, the back-cast stretch shaded, every rebalance marked with a brass tick
// that names what came in and what went out. SVG, so it is crisp at any size and costs nothing on a phone.
import { useMemo, useRef, useState } from "react";
import type { Series } from "../idx/idx";
import { usd } from "../data";

export function IndexChart({ series, live, height = 200 }: { series: Series | null; live?: number; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const box = useRef<SVGSVGElement>(null);
  const W = 1000, H = height * 2.4;
  const pts = useMemo(() => {
    if (!series?.pts.length) return [];
    const p = series.pts.slice();
    if (live && live > 0) p.push([Date.now(), live]);
    return p;
  }, [series, live]);
  const geo = useMemo(() => {
    if (pts.length < 2) return null;
    const t0 = pts[0][0], t1 = pts[pts.length - 1][0];
    let lo = Infinity, hi = -Infinity;
    for (const [, v] of pts) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    const pad = (hi - lo) * 0.12 || hi * 0.01;
    lo -= pad; hi += pad;
    const x = (t: number) => ((t - t0) / (t1 - t0 || 1)) * W;
    const y = (v: number) => H - ((v - lo) / (hi - lo || 1)) * H;
    const d = pts.map(([t, v], i) => `${i ? "L" : "M"}${x(t).toFixed(1)},${y(v).toFixed(1)}`).join("");
    const up = pts[pts.length - 1][1] >= pts[0][1];
    const bf = series?.backfill?.until && series.backfill.until > t0 ? Math.min(W, x(series.backfill.until)) : 0;
    const marks = (series?.rebalances ?? []).filter((r) => r.t >= t0 && (r.added.length || r.removed.length)).map((r) => ({ x: x(r.t), r }));
    return { d, area: d + `L${W},${H}L0,${H}Z`, x, y, t0, t1, lo, hi, up, bf, marks };
  }, [pts, series, H]);
  if (!geo) return <div className="ix-chart empty" style={{ height }}><span className="chart-note mono">CHARTING…</span></div>;
  const hv = hover !== null ? pts[hover] : null;
  const onMove = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    const t = geo.t0 + ((e.clientX - r.left) / r.width) * (geo.t1 - geo.t0);
    let best = 0;
    for (let i = 0; i < pts.length; i++) if (Math.abs(pts[i][0] - t) < Math.abs(pts[best][0] - t)) best = i;
    setHover(best);
  };
  const col = geo.up ? "#d6b26a" : "#d0786c";
  return (
    <div className="ix-chart" style={{ height }}>
      <svg ref={box} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img" aria-label="Value of one share over time">
        <defs>
          <linearGradient id="ixg" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={col} stopOpacity="0.28" />
            <stop offset="1" stopColor={col} stopOpacity="0" />
          </linearGradient>
          <pattern id="ixh" width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="14" stroke="#ffffff" strokeOpacity="0.045" strokeWidth="6" /></pattern>
        </defs>
        {geo.bf > 0 && <rect x="0" y="0" width={geo.bf} height={H} fill="url(#ixh)" />}
        <path d={geo.area} fill="url(#ixg)" />
        <path d={geo.d} fill="none" stroke={col} strokeWidth="2.6" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        {geo.marks.map((m, i) => <line key={i} x1={m.x} x2={m.x} y1={0} y2={H} stroke="#b89150" strokeOpacity="0.7" strokeWidth="1.2" strokeDasharray="5 6" vectorEffect="non-scaling-stroke" />)}
        {hv && <line x1={geo.x(hv[0])} x2={geo.x(hv[0])} y1={0} y2={H} stroke="#f2f2f2" strokeOpacity="0.25" vectorEffect="non-scaling-stroke" />}
        {hv && <circle cx={geo.x(hv[0])} cy={geo.y(hv[1])} r="7" fill={col} stroke="#050505" strokeWidth="3" vectorEffect="non-scaling-stroke" />}
      </svg>
      {geo.marks.map((m, i) => (
        <span key={i} className="ix-mark mono" style={{ left: `${(m.x / W) * 100}%` }} title={`Rebalanced: ${m.r.added.map((a) => "+" + a.s).join(" ")} ${m.r.removed.map((a) => "−" + a.s).join(" ")}`}>
          {[...m.r.added.map((a) => "+" + a.s), ...m.r.removed.map((a) => "−" + a.s)].slice(0, 2).join(" ")}
        </span>
      ))}
      {geo.bf > 40 && <span className="ix-bf mono">BACK-CAST WITH TODAY’S MEMBERS</span>}
      <span className="ix-hi mono">{usd(geo.hi)}</span>
      <span className="ix-lo mono">{usd(geo.lo)}</span>
      {hv && (
        <span className="ix-tip mono" style={{ left: `${(geo.x(hv[0]) / W) * 100}%` }}>
          {usd(hv[1])} · {new Date(hv[0]).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
        </span>
      )}
    </div>
  );
}

/** A tiny sparkline for lists. */
export function Spark({ v, w = 96, h = 28 }: { v: number[]; w?: number; h?: number }) {
  if (!v || v.length < 2) return <svg width={w} height={h} aria-hidden />;
  const lo = Math.min(...v), hi = Math.max(...v);
  const d = v.map((x, i) => `${i ? "L" : "M"}${((i / (v.length - 1)) * w).toFixed(1)},${(h - 2 - ((x - lo) / (hi - lo || 1)) * (h - 4)).toFixed(1)}`).join("");
  return <svg width={w} height={h} aria-hidden><path d={d} fill="none" stroke={v[v.length - 1] >= v[0] ? "#d6b26a" : "#d0786c"} strokeWidth="1.5" /></svg>;
}
