// Every wing's index on the floor itself: a big bronze-cased board at the end of each wing's aisle (seen from the door
// all the way down), a brass easel inside the Vault's entrance, a small plaque at each wing's door, and the Museum's
// own board in the rotunda. Each shows the live value of one share and a chart that keeps redrawing, rebalances marked.
// Click one to open the index. The rotunda also gets the checkout desk.
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { fetchSeries, liveValue, type IndexNow, type Series } from "../idx/idx";
import { getState, setState, useStore } from "../store";
import { quality } from "./quality";
import { nav } from "./Player";
import { brass } from "./materials";

type Board = { key: string; w: string; pos: [number, number, number]; yaw: number; W: number; H: number; kind: "board" | "plaque" };
const face = (x: number, z: number) => Math.atan2(x, z); // yaw that turns local +z toward (x, z)
export const BOARDS: Board[] = [
  { key: "east", w: "east", pos: [45.0, 2.02, 0], yaw: face(-1, 0), W: 4.4, H: 2.55, kind: "board" },
  { key: "west", w: "west", pos: [-45.0, 2.02, 0], yaw: face(1, 0), W: 4.4, H: 2.55, kind: "board" },
  { key: "ne", w: "ne", pos: [39.0, 2.02, -35.5], yaw: face(-1, 0), W: 4.4, H: 2.55, kind: "board" },
  { key: "nw", w: "nw", pos: [-39.0, 2.02, -35.5], yaw: face(1, 0), W: 4.4, H: 2.55, kind: "board" },
  { key: "vault", w: "vault", pos: [-3.55, 1.75, -14.4], yaw: face(0.32, 1), W: 2.3, H: 1.45, kind: "board" },
  // flanking the Vault door, between the rotunda's torchères: the Museum's board left, the checkout desk right
  { key: "museum", w: "museum", pos: [-4.6, 2.0, -8.95], yaw: face(4.6, 8.95), W: 2.8, H: 1.66, kind: "board" },
  // door plaques: small, at eye height, where you step in
  { key: "p-east", w: "east", pos: [15.3, 1.45, 3.2], yaw: face(-1, -0.25), W: 0.86, H: 0.34, kind: "plaque" },
  { key: "p-west", w: "west", pos: [-15.3, 1.45, 3.2], yaw: face(1, -0.25), W: 0.86, H: 0.34, kind: "plaque" },
  { key: "p-ne", w: "ne", pos: [11.6, 1.45, -32.6], yaw: face(-1, -0.25), W: 0.86, H: 0.34, kind: "plaque" },
  { key: "p-nw", w: "nw", pos: [-11.6, 1.45, -32.6], yaw: face(1, -0.25), W: 0.86, H: 0.34, kind: "plaque" },
];
export const DESK = { pos: [4.25, 0, -8.35] as [number, number, number], yaw: face(-4.25, 8.35) };

/** Footprints for the walkable plan. */
export function boardObstacles() {
  const out = BOARDS.map((b) => {
    const hw = b.kind === "board" ? b.W / 2 + 0.2 : 0.3;
    const hx = Math.abs(Math.cos(b.yaw)) * hw + Math.abs(Math.sin(b.yaw)) * 0.35;
    const hz = Math.abs(Math.sin(b.yaw)) * hw + Math.abs(Math.cos(b.yaw)) * 0.35;
    return { x0: b.pos[0] - hx, z0: b.pos[2] - hz, x1: b.pos[0] + hx, z1: b.pos[2] + hz };
  });
  out.push({ x0: DESK.pos[0] - 1.45, z0: DESK.pos[2] - 1.45, x1: DESK.pos[0] + 1.45, z1: DESK.pos[2] + 1.45 });
  return out;
}

// ------------------------------------------------------------------------------------------------ drawing
const C = { bg: "#0b0a09", line: "#2a2622", fg: "#f2f2f2", muted: "#b9bcc2", dim: "#8a837b", gold: "#d6b26a", pos: "#3fb37f", neg: "#d0786c" };
const money = (v: number) => "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const chg = (v: number | null) => (v === null ? "" : (v >= 0 ? "▲ " : "▼ ") + Math.abs(v).toFixed(2) + "%");

function marble(c: CanvasRenderingContext2D, W: number, H: number, seed: number) {
  const g = c.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, "#0e0d0c"); g.addColorStop(1, "#070606");
  c.fillStyle = g; c.fillRect(0, 0, W, H);
  // a few soft veins
  let s = seed * 9301 + 49297;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  c.globalAlpha = 0.06; c.strokeStyle = "#d8cdb8";
  for (let i = 0; i < 7; i++) {
    c.lineWidth = 1 + rnd() * 2.5;
    c.beginPath();
    let x = rnd() * W, y = -20;
    c.moveTo(x, y);
    while (y < H + 20) { x += (rnd() - 0.45) * W * 0.08; y += H * (0.05 + rnd() * 0.08); c.lineTo(x, y); }
    c.stroke();
  }
  c.globalAlpha = 1;
}
function frame(c: CanvasRenderingContext2D, W: number, H: number, k: number) {
  c.strokeStyle = "rgba(214,178,106,0.55)"; c.lineWidth = 3 * k; c.strokeRect(14 * k, 14 * k, W - 28 * k, H - 28 * k);
  c.strokeStyle = "rgba(214,178,106,0.18)"; c.lineWidth = 1 * k; c.strokeRect(24 * k, 24 * k, W - 48 * k, H - 48 * k);
}

function drawBoard(cv: HTMLCanvasElement, ix: IndexNow, v: number, series: Series | null, next: number | null, seed: number) {
  const c = cv.getContext("2d")!;
  const W = cv.width, H = cv.height, k = W / 1600;
  marble(c, W, H, seed);
  frame(c, W, H, k);
  const L = 70 * k, R = W - 70 * k;
  c.textBaseline = "alphabetic";
  c.fillStyle = C.gold; c.font = `500 ${22 * k}px "JetBrains Mono"`;
  c.fillText((ix.w === "museum" ? "COMPOSITE OF COMPOSITES" : "WING INDEX") + `  ·  $${ix.symbol}`, L, 92 * k);
  c.fillStyle = C.fg; c.font = `400 ${84 * k}px "Instrument Serif"`;
  c.fillText(ix.name, L, 178 * k);
  c.textAlign = "right";
  c.font = `500 ${78 * k}px "JetBrains Mono"`; c.fillStyle = C.fg;
  c.fillText(money(v), R, 170 * k);
  c.font = `500 ${26 * k}px "JetBrains Mono"`;
  c.fillStyle = (ix.ch24 ?? 0) >= 0 ? C.pos : C.neg;
  c.fillText(chg(ix.ch24) + " 24H", R, 92 * k);
  c.fillStyle = C.dim; c.font = `400 ${22 * k}px "Inter"`;
  c.fillText("value of one share · started at $100", R, 214 * k);
  c.textAlign = "left";
  // chart
  const x0 = L, x1 = R, y0 = 262 * k, y1 = H - 210 * k;
  c.strokeStyle = C.line; c.lineWidth = 1 * k;
  c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y0); c.moveTo(x0, y1); c.lineTo(x1, y1); c.stroke();
  const pts = series?.pts?.length ? [...series.pts, [Date.now(), v] as [number, number]] : ix.spark.map((s, i) => [i, s] as [number, number]).concat(v ? [[ix.spark.length, v]] : []);
  if (pts.length > 1) {
    const t0 = pts[0][0], t1 = pts[pts.length - 1][0];
    let lo = Infinity, hi = -Infinity; for (const [, y] of pts) { lo = Math.min(lo, y); hi = Math.max(hi, y); }
    const pad = (hi - lo) * 0.12 || hi * 0.01; lo -= pad; hi += pad;
    const X = (t: number) => x0 + ((t - t0) / (t1 - t0 || 1)) * (x1 - x0);
    const Y = (y: number) => y1 - ((y - lo) / (hi - lo || 1)) * (y1 - y0);
    const up = pts[pts.length - 1][1] >= pts[0][1];
    const col = up ? C.gold : C.neg;
    // rebalances
    c.setLineDash([8 * k, 10 * k]); c.strokeStyle = "rgba(184,145,80,0.7)"; c.lineWidth = 2 * k;
    c.font = `500 ${18 * k}px "JetBrains Mono"`; c.fillStyle = "#b89150";
    for (const r of series?.rebalances ?? []) {
      if (r.t < t0 || !(r.added.length + r.removed.length)) continue;
      const x = X(r.t);
      c.beginPath(); c.moveTo(x, y0); c.lineTo(x, y1); c.stroke();
      c.fillText([...r.added.map((a) => "+" + a.s), ...r.removed.map((a) => "−" + a.s)].slice(0, 2).join(" "), Math.min(x + 8 * k, x1 - 200 * k), y0 + 26 * k);
    }
    c.setLineDash([]);
    const grad = c.createLinearGradient(0, y0, 0, y1);
    grad.addColorStop(0, up ? "rgba(214,178,106,0.30)" : "rgba(208,120,108,0.28)"); grad.addColorStop(1, "rgba(0,0,0,0)");
    c.beginPath();
    pts.forEach(([t, y], i) => (i ? c.lineTo(X(t), Y(y)) : c.moveTo(X(t), Y(y))));
    c.lineTo(x1, y1); c.lineTo(x0, y1); c.closePath(); c.fillStyle = grad; c.fill();
    c.beginPath();
    pts.forEach(([t, y], i) => (i ? c.lineTo(X(t), Y(y)) : c.moveTo(X(t), Y(y))));
    c.strokeStyle = col; c.lineWidth = 4 * k; c.lineJoin = "round"; c.stroke();
    // live dot
    const lx = X(pts[pts.length - 1][0]), ly = Y(pts[pts.length - 1][1]);
    c.fillStyle = col; c.beginPath(); c.arc(lx, ly, 9 * k, 0, Math.PI * 2); c.fill();
    c.strokeStyle = "rgba(214,178,106,0.35)"; c.lineWidth = 3 * k; c.beginPath(); c.arc(lx, ly, 18 * k, 0, Math.PI * 2); c.stroke();
    c.fillStyle = C.dim; c.font = `400 ${20 * k}px "JetBrains Mono"`; c.textAlign = "right";
    c.fillText(money(hi), x1, y0 - 10 * k); c.fillText(money(lo), x1, y1 + 28 * k); c.textAlign = "left";
    c.fillText(series ? "24 HOURS · LIVE" : "24 HOURS", x0, y1 + 28 * k);
  }
  // members strip
  const ms = [...ix.members].sort((a, b) => b.w - a.w).slice(0, ix.w === "museum" ? 6 : 10);
  const colW = (x1 - x0) / Math.max(5, Math.ceil(ms.length / 2));
  ms.forEach((m, i) => {
    const col = i % Math.max(5, Math.ceil(ms.length / 2)), row = Math.floor(i / Math.max(5, Math.ceil(ms.length / 2)));
    const x = x0 + col * colW, y = H - 130 * k + row * 44 * k;
    c.fillStyle = C.fg; c.font = `500 ${24 * k}px "JetBrains Mono"`;
    const label = ix.w === "museum" ? (m.s ?? "") : "$" + (m.s ?? "");
    c.fillText(label.slice(0, 9), x, y);
    c.fillStyle = C.gold; c.fillText((m.w * 100).toFixed(1) + "%", x + Math.min(colW * 0.58, c.measureText(label.slice(0, 9)).width + 14 * k), y);
  });
  c.fillStyle = C.dim; c.font = `400 ${19 * k}px "Inter"`;
  const mins = next ? Math.max(0, Math.ceil((next - Date.now()) / 60000)) : null;
  c.fillText(`Live from Montra · rebalances when a re-rank changes the wing${mins !== null ? ` · next re-rank in ${mins} min` : ""} · click for the full chart`, x0, H - 40 * k);
}

function drawPlaque(cv: HTMLCanvasElement, ix: IndexNow, v: number) {
  const c = cv.getContext("2d")!;
  const W = cv.width, H = cv.height, k = W / 640;
  const g = c.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, "#b89150"); g.addColorStop(0.5, "#d8b46c"); g.addColorStop(1, "#9c7740");
  c.fillStyle = g; c.fillRect(0, 0, W, H);
  c.strokeStyle = "rgba(60,40,15,0.55)"; c.lineWidth = 3 * k; c.strokeRect(8 * k, 8 * k, W - 16 * k, H - 16 * k);
  const ink = "#24180a";
  c.fillStyle = ink; c.font = `500 ${22 * k}px "JetBrains Mono"`; c.textBaseline = "alphabetic";
  c.fillText(`WING INDEX  $${ix.symbol}`, 30 * k, 62 * k);
  c.font = `500 ${70 * k}px "JetBrains Mono"`;
  c.fillText(money(v), 30 * k, 160 * k);
  c.textAlign = "right"; c.font = `500 ${30 * k}px "JetBrains Mono"`;
  c.fillStyle = (ix.ch24 ?? 0) >= 0 ? "#1f5c3f" : "#7a2c22";
  c.fillText(chg(ix.ch24), W - 30 * k, 62 * k);
  c.fillStyle = ink; c.font = `400 ${22 * k}px "Inter"`;
  c.fillText("one share · live", W - 30 * k, 160 * k);
  c.textAlign = "left";
}

// ------------------------------------------------------------------------------------------------ component
export function IndexBoards() {
  const { camera } = useThree();
  const idx = useStore((s) => s.idx);
  const frameM = useMemo(() => new THREE.MeshStandardMaterial({ color: new THREE.Color(0.16, 0.11, 0.07), metalness: 1, roughness: 0.42 }), []);
  const brassM = useMemo(() => brass(0.3), []);
  const blank = useMemo(() => new THREE.MeshStandardMaterial({ color: 0x0b0a09, roughness: 0.8 }), []);
  type Live = { cv: HTMLCanvasElement; tex: THREE.CanvasTexture; mat: THREE.MeshStandardMaterial; key: string };
  const live = useRef(new Map<string, Live>());
  const faces = useRef<Record<string, THREE.Mesh | null>>({});
  const series = useRef(new Map<string, { at: number; s: Series | null }>());
  const tick = useRef(0);
  useEffect(() => {
    const t = setTimeout(() => {
      const extra = Object.values(faces.current).filter(Boolean) as THREE.Object3D[];
      nav.pickTargets = [...nav.pickTargets.filter((o) => !o.userData.index), ...extra];
    }, 500);
    return () => clearTimeout(t);
  });
  useFrame(() => {
    if (++tick.current % 12) return;
    const s = getState();
    if (!s.idx) return;
    for (const b of BOARDS) {
      const mesh = faces.current[b.key];
      if (!mesh) continue;
      const d = camera.position.distanceTo(new THREE.Vector3(b.pos[0], b.pos[1], b.pos[2]));
      const near = b.kind === "board" ? 46 : 18;
      let l = live.current.get(b.key);
      const ix = s.idx.indexes[b.w];
      if (!ix) continue;
      if (d < near) {
        if (!l) {
          const cv = document.createElement("canvas");
          cv.width = b.kind === "board" ? (quality.mobile ? 1024 : 1600) : 640;
          cv.height = Math.round(cv.width * (b.H / b.W));
          const tex = new THREE.CanvasTexture(cv);
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.anisotropy = quality.aniso;
          const mat = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: b.kind === "board" ? 0.42 : 0.18, roughness: b.kind === "board" ? 0.6 : 0.38, metalness: b.kind === "board" ? 0 : 0.5 });
          l = { cv, tex, mat, key: "" };
          live.current.set(b.key, l);
          mesh.material = mat;
        }
        // the full-day series for the big boards, refetched every minute while someone is near
        let sr = series.current.get(b.w);
        if (b.kind === "board" && d < 34 && (!sr || Date.now() - sr.at > 60000)) {
          sr = { at: Date.now(), s: sr?.s ?? null };
          series.current.set(b.w, sr);
          fetchSeries(b.w, "1d").then((x) => { series.current.set(b.w, { at: Date.now(), s: x }); live.current.forEach((y) => (y.key = "")); }).catch(() => {});
        }
        const v = liveValue(ix, s.idx.indexes);
        const key = `${v.toFixed(5)}|${ix.ch24}|${sr?.s?.pts.length ?? 0}|${Math.floor(Date.now() / 60000)}`;
        if (l.key !== key) {
          if (b.kind === "board") drawBoard(l.cv, ix, v, sr?.s ?? null, s.collection?.next ?? null, b.key.length * 7 + b.pos[0]);
          else drawPlaque(l.cv, ix, v);
          l.tex.needsUpdate = true;
          l.key = key;
        }
      } else if (l && d > near + 8) {
        l.tex.dispose(); l.mat.dispose(); live.current.delete(b.key); mesh.material = blank;
      }
    }
  });
  if (!idx) return null;
  return (
    <>
      {BOARDS.map((b) => (
        <group key={b.key} position={b.pos} rotation={[0, b.yaw, 0]}>
          <mesh position={[0, 0, -0.05]} material={b.kind === "board" ? frameM : brassM}>
            <boxGeometry args={[b.W + (b.kind === "board" ? 0.1 : 0.04), b.H + (b.kind === "board" ? 0.1 : 0.04), b.kind === "board" ? 0.09 : 0.03]} />
          </mesh>
          <mesh ref={(r) => { faces.current[b.key] = r; }} material={blank} userData={{ index: b.w }}>
            <planeGeometry args={[b.W, b.H]} />
          </mesh>
          {b.kind === "board" ? (
            <>
              {[-1, 1].map((sd) => (
                <mesh key={sd} position={[sd * (b.W / 2 - 0.3), -(b.pos[1] - b.H / 2) / 2 - b.H / 2, -0.05]} material={frameM}>
                  <boxGeometry args={[0.07, b.pos[1] - b.H / 2, 0.07]} />
                </mesh>
              ))}
              <mesh position={[0, -b.pos[1] + 0.02, -0.05]} material={frameM}><boxGeometry args={[b.W * 0.9, 0.04, 0.36]} /></mesh>
              {/* a brass picture light along the top */}
              <mesh position={[0, b.H / 2 + 0.1, 0.12]} rotation={[0, 0, Math.PI / 2]} material={brassM}><cylinderGeometry args={[0.028, 0.028, b.W * 0.72, 16]} /></mesh>
              {[-1, 1].map((sd) => <mesh key={"arm" + sd} position={[sd * b.W * 0.3, b.H / 2 + 0.07, 0.04]} rotation={[0.9, 0, 0]} material={brassM}><cylinderGeometry args={[0.008, 0.008, 0.16, 8]} /></mesh>)}
            </>
          ) : (
            <mesh position={[0, -b.pos[1] / 2 - b.H / 4, -0.06]} material={brassM}><cylinderGeometry args={[0.025, 0.04, b.pos[1] - b.H / 2, 12]} /></mesh>
          )}
        </group>
      ))}
      <CheckoutDesk />
    </>
  );
}

/** The checkout desk: black marble top, walnut front, brass rails, a service bell and a sign. Click to check out. */
function CheckoutDesk() {
  const n = useStore((s) => s.cart.length);
  const sign = useMemo(() => {
    const cv = document.createElement("canvas"); cv.width = 1024; cv.height = 256;
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    return { cv, tex };
  }, []);
  useEffect(() => {
    const c = sign.cv.getContext("2d")!;
    const W = 1024, H = 256;
    const g = c.createLinearGradient(0, 0, W, H); g.addColorStop(0, "#b89150"); g.addColorStop(0.5, "#d8b46c"); g.addColorStop(1, "#9c7740");
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    c.strokeStyle = "rgba(60,40,15,0.55)"; c.lineWidth = 4; c.strokeRect(10, 10, W - 20, H - 20);
    c.fillStyle = "#24180a"; c.textAlign = "center";
    c.font = `500 30px "JetBrains Mono"`; c.fillText("COMPOSITES  ·  THE CHECKOUT DESK", W / 2, 74);
    c.font = `400 96px "Instrument Serif"`; c.fillText(n ? `${n} in your basket` : "Bring your basket", W / 2, 190);
    sign.tex.needsUpdate = true;
  }, [n, sign]);
  const wood = useMemo(() => new THREE.MeshStandardMaterial({ color: new THREE.Color(0.11, 0.06, 0.035), roughness: 0.45, metalness: 0 }), []);
  const stone = useMemo(() => new THREE.MeshPhysicalMaterial({ color: new THREE.Color(0.02, 0.02, 0.022), roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.05 }), []);
  const brassM = useMemo(() => brass(0.25), []);
  const pick = useRef<THREE.Mesh>(null!);
  useEffect(() => {
    const t = setTimeout(() => { if (pick.current) nav.pickTargets = [...nav.pickTargets.filter((o) => !o.userData.desk), pick.current]; }, 600);
    return () => clearTimeout(t);
  });
  const bell = useRef<THREE.Group>(null!);
  useFrame(({ clock }) => { if (bell.current) bell.current.rotation.z = Math.sin(clock.elapsedTime * 1.3) * 0.02; });
  return (
    <group position={DESK.pos} rotation={[0, DESK.yaw, 0]}>
      {/* counter: curved front would be nicer; a long walnut body with marble top reads as a museum shop desk */}
      <mesh position={[0, 0.5, 0]} material={wood}><boxGeometry args={[2.6, 1.0, 0.72]} /></mesh>
      {[-0.9, -0.3, 0.3, 0.9].map((x) => <mesh key={x} position={[x, 0.5, 0.362]} material={brassM}><boxGeometry args={[0.02, 0.86, 0.01]} /></mesh>)}
      <mesh position={[0, 0.06, 0.37]} material={brassM}><boxGeometry args={[2.62, 0.05, 0.02]} /></mesh>
      <mesh position={[0, 1.03, 0.02]} material={stone}><boxGeometry args={[2.78, 0.06, 0.86]} /></mesh>
      <mesh position={[0, 1.065, 0.45]} material={brassM}><boxGeometry args={[2.8, 0.012, 0.012]} /></mesh>
      {/* service bell */}
      <group ref={bell} position={[0.85, 1.07, 0.1]}>
        <mesh material={brassM} position={[0, 0.005, 0]}><cylinderGeometry args={[0.07, 0.075, 0.012, 32]} /></mesh>
        <mesh material={brassM} position={[0, 0.012, 0]}><sphereGeometry args={[0.06, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2]} /></mesh>
        <mesh material={brassM} position={[0, 0.08, 0]}><cylinderGeometry args={[0.006, 0.006, 0.03, 8]} /></mesh>
      </group>
      {/* a small brass ledger stand */}
      <mesh position={[-0.7, 1.14, 0.05]} rotation={[-0.5, 0, 0]} material={brassM}><boxGeometry args={[0.5, 0.34, 0.015]} /></mesh>
      {/* the sign above on two brass rods */}
      <mesh position={[0, 2.25, -0.25]}>
        <planeGeometry args={[2.3, 0.575]} />
        <meshStandardMaterial map={sign.tex} emissiveMap={sign.tex} emissive={0xffffff} emissiveIntensity={0.25} metalness={0.5} roughness={0.38} />
      </mesh>
      {[-1, 1].map((s) => <mesh key={s} position={[s * 1.05, 1.62, -0.25]} material={brassM}><cylinderGeometry args={[0.012, 0.012, 1.2, 8]} /></mesh>)}
      <mesh ref={pick} position={[0, 1.2, 0]} visible={false} userData={{ desk: true }}><boxGeometry args={[2.8, 2.4, 1]} /></mesh>
      <pointLight position={[0, 1.9, 0.9]} intensity={2.2} distance={4.5} decay={2} color={new THREE.Color(1, 0.84, 0.62)} />
    </group>
  );
}

export function onBoardPick(o: THREE.Object3D) {
  if (o.userData.index) { setState({ indexPanel: o.userData.index, selected: null }); return true; }
  if (o.userData.desk) { setState({ checkout: true, selected: null }); return true; }
  return false;
}
