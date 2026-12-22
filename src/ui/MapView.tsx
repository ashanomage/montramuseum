// The museum map: a full plan (M) with every wing, every exhibit as its logo, and where you are; plus a small
// heading-up minimap in the corner. Click a logo to go to that exhibit, a wing's name to walk in through its door.
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef } from "react";
import { WING_NAMES } from "../data";
import { nav } from "../scene/Player";
import { isTouch, reducedMotion } from "../scene/quality";
import { selectExhibit } from "../App";
import { setState, useStore } from "../store";

const ease = [0.16, 1, 0.3, 1] as const;

export type MapExhibit = { address: string; wing: string; x: number; z: number; kind: string };
export type MapRooms = Record<string, { name: string; bounds: number[] }>;

// entrances, in three.js space: where "go to this wing" puts you, and which way you face
export const ENTRANCES: Record<string, { x: number; z: number; yaw: number }> = {
  vestibule: { x: 0, z: 34, yaw: 0 },
  rotunda: { x: 0, z: 8.5, yaw: 0 },
  hall: { x: 0, z: -14.5, yaw: 0 },
  east: { x: 16, z: 0, yaw: -Math.PI / 2 },
  west: { x: -16, z: 0, yaw: Math.PI / 2 },
  ne: { x: 12, z: -35.5, yaw: -Math.PI / 2 },
  nw: { x: -12, z: -35.5, yaw: Math.PI / 2 },
};
const ROOM_KEY: Record<string, string> = { hall: "vault", vestibule: "vestibule", rotunda: "rotunda", east: "east", west: "west", ne: "ne", nw: "nw" };

// passages that join the rooms (blender x0, y0, x1, y1)
const PASSAGES = [[-3, -13.4, 3, -10.4], [-3, 10.4, 3, 13.4], [10.4, -3, 14, 3], [-14, -3, -10.4, 3], [7, 33, 10, 38], [-10, 33, -7, 38], [-3, 60, 3, 63.2]];

function Plan({ rooms, exhibits, tokens, labels, onExhibit, onRoom }: {
  rooms: MapRooms; exhibits: MapExhibit[]; tokens: Record<string, { imageUrl?: string; symbol: string }>; labels: boolean;
  onExhibit?: (e: MapExhibit) => void; onRoom?: (k: string) => void;
}) {
  return (
    <g>
      <defs>
        <clipPath id="coin" clipPathUnits="objectBoundingBox"><circle cx="0.5" cy="0.5" r="0.5" /></clipPath>
      </defs>
      {PASSAGES.map(([x0, y0, x1, y1], i) => (
        <rect key={i} x={x0} y={-y1} width={x1 - x0} height={y1 - y0} className="m-room" />
      ))}
      {Object.entries(rooms).map(([k, r]) => {
        if (k === "rotunda") return <circle key={k} cx={0} cy={0} r={11} className="m-room" />;
        const [x0, y0, x1, y1] = r.bounds;
        return <rect key={k} x={x0} y={-y1} width={x1 - x0} height={y1 - y0} className="m-room" />;
      })}
      <circle cx={0} cy={0} r={2.3} className="m-oculus" />
      {labels &&
        Object.entries(rooms).map(([k, r]) => {
          const [x0, y0, x1, y1] = r.bounds;
          const cx = k === "rotunda" ? 0 : (x0 + x1) / 2;
          const cy = k === "rotunda" ? 6.5 : k === "vestibule" ? -(y0 + y1) / 2 : -y1 + 3.2;
          const name = WING_NAMES[ROOM_KEY[k]] ?? r.name;
          return (
            <g key={k} className="m-label" onClick={() => onRoom?.(k)} role="button" tabIndex={0} aria-label={`Go to ${name}`}
              onKeyDown={(e) => e.key === "Enter" && onRoom?.(k)}>
              <text x={cx} y={cy} textAnchor="middle" transform={k === "vestibule" ? `rotate(-90 ${cx} ${cy})` : undefined}>{name}</text>
            </g>
          );
        })}
      {exhibits.map((e) => {
        const t = tokens[e.address];
        const s = e.kind === "rotunda" ? 3.2 : e.kind === "daily" ? 2.6 : 2.1;
        return (
          <g key={e.address + e.wing} className="m-ex" onClick={() => onExhibit?.(e)} transform={`translate(${e.x} ${e.z})`}>
            <circle r={s / 2 + 0.25} className={"m-ring" + (e.kind === "daily" ? " daily" : "")} />
            {t?.imageUrl ? (
              <image href={t.imageUrl} x={-s / 2} y={-s / 2} width={s} height={s} clipPath="url(#coin)" preserveAspectRatio="xMidYMid slice" />
            ) : (
              <text textAnchor="middle" dy="0.35" className="m-sym">{t?.symbol.slice(0, 4)}</text>
            )}
            {labels && <title>{t?.symbol}</title>}
          </g>
        );
      })}
    </g>
  );
}

function Me({ size }: { size: number }) {
  return (
    <g className="m-me">
      <circle r={size * 1.9} className="m-me-halo" />
      <path d={`M0 ${-size * 1.6} L${size} ${size} L0 ${size * 0.45} L${-size} ${size} Z`} />
    </g>
  );
}

export function MapView({ rooms, exhibits }: { rooms: MapRooms; exhibits: MapExhibit[] }) {
  const open = useStore((s) => s.map);
  const entered = useStore((s) => s.entered);
  const tokens = useStore((s) => s.tokens);
  const room = useStore((s) => s.room);
  const big = useRef<SVGGElement>(null);
  const mini = useRef<SVGGElement>(null);
  const miniMe = useRef<SVGGElement>(null);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.("input, textarea")) return;
      if (e.key.toLowerCase() === "m") setState((s) => ({ map: !s.map }));
      if (e.key === "Escape") setState({ map: false });
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, []);

  // follow the visitor every frame
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const { x, z, yaw } = nav.pose;
      const deg = (-yaw * 180) / Math.PI;
      big.current?.setAttribute("transform", `translate(${x} ${z}) rotate(${deg})`);
      // minimap: heading up, so the world turns around you
      mini.current?.setAttribute("transform", `rotate(${-deg}) translate(${-x} ${-z})`);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const goExhibit = (e: MapExhibit) => {
    setState({ map: false });
    selectExhibit(e.address, e.wing);
  };
  const goRoom = (k: string) => {
    const p = ENTRANCES[k];
    if (!p) return;
    setState({ map: false, selected: null, gotoPoint: { ...p, t: Date.now() } });
  };
  const vb = useMemo(() => "-50 -66 100 106", []);

  if (!entered) return null;
  return (
    <>
      {!open && (
        <button className={"minimap" + (isTouch ? " touch" : "")} onClick={() => setState({ map: true })} aria-label="Open the map (M)">
          <svg viewBox="-17 -17 34 34" aria-hidden>
            <g ref={mini}>
              <Plan rooms={rooms} exhibits={exhibits} tokens={tokens} labels={false} />
            </g>
            <g ref={miniMe}><Me size={0.9} /></g>
          </svg>
          <span className="minimap-room mono">{(WING_NAMES[ROOM_KEY[room] ?? room] ?? "").toUpperCase()}</span>
        </button>
      )}
      <AnimatePresence>
        {open && (
          <motion.div className="map" role="dialog" aria-label="Museum map" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reducedMotion ? 0 : 0.35 }}>
            <header className="map-head">
              <div>
                <p className="label">The Montra Museum</p>
                <h2 className="map-title">The <em>map</em></h2>
              </div>
              <button className="btn-ghost" onClick={() => setState({ map: false })}>Close <kbd>M</kbd></button>
            </header>
            <motion.svg viewBox={vb} className="map-svg" initial={{ scale: 0.97 }} animate={{ scale: 1 }} transition={{ duration: reducedMotion ? 0 : 0.6, ease }}>
              <Plan rooms={rooms} exhibits={exhibits} tokens={tokens} labels onExhibit={goExhibit} onRoom={goRoom} />
              <g ref={big}><Me size={1.1} /></g>
              <g className="m-compass" transform="translate(44 -60)">
                <text textAnchor="middle" y={-1.6}>N</text>
                <path d="M0 -0.8 L0.9 2 L0 1.3 L-0.9 2 Z" />
              </g>
            </motion.svg>
            <p className="map-foot mono">CLICK A LOGO TO VISIT IT · CLICK A WING’S NAME TO WALK IN · M OR ESC TO CLOSE</p>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
