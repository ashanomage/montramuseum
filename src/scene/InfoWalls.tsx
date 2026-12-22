// Each exhibit's story lives on a freestanding wall behind it, like a real museum's interpretation panel:
// left, who it is (name, their own words, its history, where to find them); the middle stays dark so the medallion
// stands out against it; right, the live market (cap, 24h, a 7-day chart, holders, volume, trades, burns, fee).
// Textures are only created for walls near the visitor, and redrawn when their numbers change.
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { quality } from "./quality";
import {
  burnedPct, shownBurned, circSupply, date, fetchCandles, handle, int, pct, storyOf, tokenAmt, usd, usdShort, WING_NAMES,
  type Candle, type Detail, type Token,
} from "../data";
import { getState, useStore } from "../store";
import type { Spec } from "./Exhibits";
import { nav } from "./Player";

export type WallSpec = { spec: Spec; center: THREE.Vector3; yaw: number; w: number; h: number; part: "tri" | "left" | "right" };

export function wallsFor(specs: Spec[]): WallSpec[] {
  const out: WallSpec[] = [];
  for (const s of specs) {
    const f = new THREE.Vector3(s.slot.face[0], 0, s.slot.face[2]).normalize();
    const right = new THREE.Vector3(f.z, 0, -f.x);
    if (s.slot.kind === "rotunda") {
      const view = new THREE.Vector3(0, 0, 7.4);
      for (const side of [-1, 1] as const) {
        const c = new THREE.Vector3(s.pos.x, 1.95, s.pos.z).addScaledVector(right, side * 4.4).addScaledVector(f, -0.6);
        const yaw = Math.atan2(view.x - c.x, view.z - c.z);
        out.push({ spec: s, center: c, yaw, w: 2.1, h: 2.3, part: side < 0 ? "left" : "right" });
      }
    } else {
      const back = s.slot.kind === "daily" ? 1.56 : 1.3;
      const c = new THREE.Vector3(s.pos.x, 1.8, s.pos.z).addScaledVector(f, -back);
      out.push({ spec: s, center: c, yaw: s.yaw, w: 3.6, h: 1.9, part: "tri" });
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ drawing
const C = { bg: "#0d0c0b", line: "#2a2622", fg: "#f2f2f2", muted: "#b9bcc2", dim: "#8a837b", gold: "#d6b26a", pos: "#3fb37f", neg: "#d0786c" };

function wrap(c: CanvasRenderingContext2D, s: string, maxW: number, maxLines: number) {
  const words = s.replace(/\s+/g, " ").trim().split(" ");
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const t = line ? line + " " + w : w;
    if (c.measureText(t).width > maxW && line) {
      lines.push(line);
      line = w;
      if (lines.length === maxLines) break;
    } else line = t;
  }
  if (lines.length < maxLines && line) lines.push(line);
  if (lines.length === maxLines && words.join(" ").length > lines.join(" ").length + 1) {
    let l = lines[maxLines - 1];
    while (c.measureText(l + "…").width > maxW && l.length) l = l.slice(0, -1);
    lines[maxLines - 1] = l.replace(/[\s,.;:]+$/, "") + "…";
  }
  return lines;
}
function fit(c: CanvasRenderingContext2D, s: string, maxW: number, font: (px: number) => string, start: number, min = 20) {
  let px = start;
  c.font = font(px);
  const w = c.measureText(s).width;
  if (w > maxW) { px = Math.max(min, Math.floor((px * maxW) / w)); c.font = font(px); }
  while (c.measureText(s).width > maxW && px > min) c.font = font((px -= 2));
  return px;
}
const host = (u?: string) => {
  if (!u) return "";
  try { return new URL(u).host.replace(/^www\./, "") + (new URL(u).pathname.length > 1 ? new URL(u).pathname.replace(/\/$/, "") : ""); } catch { return u; }
};

function drawLore(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, t: Token, d: Detail | undefined, rank: number, wing: string) {
  const m = 0;
  let cy = y;
  c.fillStyle = C.gold;
  c.font = '500 22px "JetBrains Mono"';
  c.fillText(`NO. ${String(rank).padStart(2, "0")}  ·  ${(WING_NAMES[wing] ?? "").toUpperCase()}`, x + m, (cy += 22));
  c.fillStyle = C.fg;
  const px = fit(c, t.name, w, (p) => `400 ${p}px "Instrument Serif"`, 96, 40);
  cy += px * 0.98;
  c.fillText(t.name, x, cy);
  c.fillStyle = C.gold;
  c.font = '500 24px "JetBrains Mono"';
  c.fillText(`$${t.symbol}  ·  SINCE ${date(t.launchedAt).toUpperCase()}`, x, (cy += 40));
  cy += 30;
  const desc = (d?.description || d?.metadata?.description || "").trim();
  c.fillStyle = C.dim;
  c.font = '500 18px "JetBrains Mono"';
  c.fillText("IN THEIR WORDS", x, (cy += 18));
  c.font = 'italic 400 36px "Instrument Serif"';
  c.fillStyle = desc ? "#ebe6dc" : C.dim;
  const lines = wrap(c, desc ? `“${desc}”` : "No description. The chart speaks for it.", w, 4);
  lines.forEach((l) => c.fillText(l, x, (cy += 40)));
  cy += 22;
  const story = storyOf(t, d).slice(0, 3);
  if (story.length) {
    c.fillStyle = C.dim;
    c.font = '500 18px "JetBrains Mono"';
    c.fillText("ITS STORY", x, (cy += 18));
    c.font = '400 22px "Inter"';
    c.fillStyle = C.muted;
    for (const s of story) {
      for (const l of wrap(c, s, w - 30, 2)) c.fillText(l, x + 30, (cy += 30));
      c.fillStyle = C.gold;
      c.fillRect(x + 4, cy - 10, 12, 2);
      c.fillStyle = C.muted;
      cy += 6;
    }
  }
  // where to find them, pinned to the bottom
  const rows: [string, string][] = [];
  const x_ = handle(d?.metadata?.twitter);
  if (x_ || d?.metadata?.twitter) rows.push(["X", x_ ?? host(d?.metadata?.twitter)]);
  if (d?.metadata?.website) rows.push(["WEB", host(d.metadata.website)]);
  if (d?.metadata?.telegram) rows.push(["TG", host(d.metadata.telegram)]);
  rows.push(["TRADE", `montramarkets.xyz/token/${t.address.slice(0, 8)}…`]);
  let by = y + h - rows.length * 34;
  c.fillStyle = C.line;
  c.fillRect(x, by - 18, w, 1);
  for (const [k, v] of rows) {
    c.fillStyle = C.gold;
    c.font = '500 18px "JetBrains Mono"';
    c.fillText(k, x, by + 6);
    c.fillStyle = C.fg;
    c.font = '500 22px "JetBrains Mono"';
    let s = v;
    while (c.measureText(s).width > w - 90 && s.length > 4) s = s.slice(0, -2);
    c.fillText(s === v ? s : s + "…", x + 90, by + 6);
    by += 34;
  }
}

function drawMarket(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, t: Token, d: Detail | undefined, candles: Candle[] | undefined) {
  let cy = y;
  c.fillStyle = C.dim;
  c.font = '500 18px "JetBrains Mono"';
  c.fillText("MARKET CAP  ·  LIVE", x, (cy += 18));
  c.fillStyle = C.fg;
  const big = usd(t.marketCapUsd, 0);
  fit(c, big, w * 0.72, (p) => `500 ${p}px "JetBrains Mono"`, 64, 30);
  c.fillText(big, x, (cy += 66));
  const up = t.change24hPct >= 0;
  c.fillStyle = up ? C.pos : C.neg;
  c.font = '500 24px "JetBrains Mono"';
  c.textAlign = "right";
  c.fillText(`${pct(t.change24hPct)} 24H`, x + w, cy);
  c.textAlign = "left";
  // chart: 7 days of market cap
  const ch = h * 0.34;
  const top = cy + 24;
  c.fillStyle = "#121110";
  c.fillRect(x, top, w, ch);
  const circ = circSupply(t);
  const pts = (candles ?? []).map((k) => Number(k.close) * (k.quoteUsd ?? t.quote.usd ?? 0) * circ).filter((v) => isFinite(v) && v > 0);
  if (pts.length > 2) {
    const lo = Math.min(...pts), hi = Math.max(...pts);
    const sx = (i: number) => x + (i / (pts.length - 1)) * w;
    const sy = (v: number) => top + ch - 14 - ((v - lo) / (hi - lo || 1)) * (ch - 40);
    const g = c.createLinearGradient(0, top, 0, top + ch);
    g.addColorStop(0, "rgba(214,178,106,0.30)");
    g.addColorStop(1, "rgba(214,178,106,0)");
    c.beginPath();
    pts.forEach((v, i) => (i ? c.lineTo(sx(i), sy(v)) : c.moveTo(sx(i), sy(v))));
    c.lineTo(x + w, top + ch);
    c.lineTo(x, top + ch);
    c.closePath();
    c.fillStyle = g;
    c.fill();
    c.beginPath();
    pts.forEach((v, i) => (i ? c.lineTo(sx(i), sy(v)) : c.moveTo(sx(i), sy(v))));
    c.strokeStyle = C.gold;
    c.lineWidth = 3;
    c.lineJoin = "round";
    c.stroke();
    c.fillStyle = C.gold;
    c.beginPath();
    c.arc(x + w, sy(pts[pts.length - 1]), 6, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = C.dim;
    c.font = '500 16px "JetBrains Mono"';
    c.fillText(`HIGH ${usdShort(hi)}`, x + 12, top + 24);
    c.fillText(`7 DAYS`, x + 12, top + ch - 12);
    c.textAlign = "right";
    c.fillText(`LOW ${usdShort(lo)}`, x + w - 12, top + 24);
    c.textAlign = "left";
  } else {
    c.fillStyle = C.dim;
    c.font = '500 18px "JetBrains Mono"';
    c.textAlign = "center";
    c.fillText(candles ? "QUIET THIS WEEK" : "READING THE CHART…", x + w / 2, top + ch / 2 + 6);
    c.textAlign = "left";
  }
  cy = top + ch + 26;
  const fee = (t.totalFeePips ?? d?.pool?.totalFeePips ?? 0) / 10000;
  const b = burnedPct(t);
  const cells: [string, string][] = [
    ["HOLDERS", int(t.holders)],
    ["VOLUME 24H", usdShort(t.volume24hUsd)],
    ["TRADES", int(t.swaps)],
    ["BUYS / SELLS", d?.stats ? `${int(d.stats.buys)} / ${int(d.stats.sells)}` : "—"],
    ["PRICE", usd(t.priceUsd)],
    ["TRADING FEE", fee ? fee.toFixed(2) + "%" : "—"],
    ["PAIRED WITH", t.quote.symbol],
    ["BURNED", b > 0 ? `${b.toFixed(b < 1 ? 3 : 2)}%` : "0%"],
  ];
  const colW = w / 2, rowH = (y + h - cy) / 4;
  cells.forEach(([k, v], i) => {
    const cx = x + (i % 2) * colW, ry = cy + Math.floor(i / 2) * rowH;
    c.fillStyle = C.line;
    c.fillRect(cx, ry, colW - 16, 1);
    c.fillStyle = C.dim;
    c.font = '500 16px "JetBrains Mono"';
    c.fillText(k, cx, ry + 26);
    c.fillStyle = k === "BURNED" && b > 0 ? "#f1c27d" : C.fg;
    fit(c, v, colW - 24, (p) => `500 ${p}px "JetBrains Mono"`, 30, 16);
    c.fillText(v, cx, ry + 62);
  });
}

function drawMiddle(c: CanvasRenderingContext2D, x: number, w: number, H: number, t: Token) {
  // a soft pool where the medallion sits, then the furnace line at the foot
  const g = c.createRadialGradient(x + w / 2, H * 0.42, 10, x + w / 2, H * 0.42, w * 0.75);
  g.addColorStop(0, "rgba(214,178,106,0.10)");
  g.addColorStop(1, "rgba(214,178,106,0)");
  c.fillStyle = g;
  c.fillRect(x, 0, w, H);
  c.fillStyle = "rgba(214,178,106,0.35)";
  c.fillRect(x, 210, 1, H - 270);
  c.fillRect(x + w, 210, 1, H - 270);
  const b = burnedPct(t);
  c.textAlign = "center";
  c.fillStyle = b > 0 ? "#f1c27d" : C.dim;
  c.font = '500 18px "JetBrains Mono"';
  c.fillText("THE FURNACE", x + w / 2, 100);
  c.font = '500 40px "JetBrains Mono"';
  c.fillText(`${b.toFixed(b < 1 ? 3 : 2)}%`, x + w / 2, 148);
  c.fillStyle = C.dim;
  c.font = '400 18px "Inter"';
  c.fillText(b > 0 ? `${usdShort(tokenAmt(shownBurned(t))).replace("$", "")} ${t.symbol} burned${t.symbol === "MONTRA" ? " by buybacks" : ""}` : "nothing burned yet", x + w / 2, 180);
  c.textAlign = "left";
}

function drawWall(cv: HTMLCanvasElement, ws: WallSpec, t: Token, d: Detail | undefined, candles: Candle[] | undefined) {
  const c = cv.getContext("2d")!;
  // layouts are designed at full size; phones get a smaller canvas drawn through a scale
  const k = cv.width / (ws.part === "tri" ? 1536 : 960);
  c.setTransform(k, 0, 0, k, 0, 0);
  const W = cv.width / k, H = cv.height / k;
  const g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, "#14120f");
  g.addColorStop(1, C.bg);
  c.fillStyle = g;
  c.fillRect(0, 0, W, H);
  c.strokeStyle = "rgba(214,178,106,0.45)";
  c.lineWidth = 2;
  c.strokeRect(18, 18, W - 36, H - 36);
  c.textBaseline = "alphabetic";
  const p = ws.spec.p;
  const pad = 64;
  if (ws.part === "tri") {
    const side = W * 0.36;
    drawLore(c, pad, pad, side - pad * 1.3, H - pad * 2, t, d, p.rank, p.wing);
    drawMiddle(c, side, W - 2 * side, H, t);
    drawMarket(c, W - side + pad * 0.3, pad, side - pad * 1.3, H - pad * 2, t, d, candles);
  } else if (ws.part === "left") {
    drawLore(c, pad, pad, W - pad * 2, H - pad * 2, t, d, p.rank, p.wing);
  } else {
    drawMarket(c, pad, pad, W - pad * 2, H - pad * 2, t, d, candles);
  }
}

// ------------------------------------------------------------------------------------------------ component
const candleCache = new Map<string, { at: number; data: Candle[] }>();

export function InfoWalls({ walls }: { walls: WallSpec[] }) {
  const { camera } = useThree();
  const frameM = useMemo(() => new THREE.MeshStandardMaterial({ color: new THREE.Color(0.16, 0.11, 0.07), metalness: 1, roughness: 0.42 }), []);
  const blank = useMemo(() => new THREE.MeshStandardMaterial({ color: 0x0d0c0b, roughness: 0.8 }), []);
  type Live = { cv: HTMLCanvasElement; tex: THREE.CanvasTexture; mat: THREE.MeshStandardMaterial; key: string };
  const live = useRef(new Map<number, Live>());
  const faces = useRef<(THREE.Mesh | null)[]>([]);
  const tick = useRef(0);
  const updatedAt = useStore((s) => s.updatedAt);
  const detailsN = useStore((s) => Object.keys(s.details).length);

  useEffect(() => {
    nav.wallTargets = faces.current.filter(Boolean) as THREE.Object3D[];
  }, [walls]);
  // redraw near walls when numbers change
  useEffect(() => {
    live.current.forEach((l) => (l.key = ""));
  }, [updatedAt, detailsN]);

  useFrame(() => {
    if (++tick.current % 10) return;   // ~6 checks a second is plenty
    const s = getState();
    // at most one new texture and one redraw per check, nearest first: no hitches while walking past a row of walls
    let budget = 1;
    const order = walls.map((ws, i) => [i, camera.position.distanceToSquared(ws.center)] as const).sort((a, b) => a[1] - b[1]).map(([i]) => i);
    order.forEach((i) => { const ws = walls[i];
      const mesh = faces.current[i];
      if (!mesh) return;
      const d = camera.position.distanceTo(ws.center);
      let l = live.current.get(i);
      if (d < quality.wallNear) {
        if (!l) {
          if (budget <= 0) return;
          budget--;
          const cv = document.createElement("canvas");
          cv.width = Math.round((ws.part === "tri" ? 1536 : 960) * quality.wallScale);
          cv.height = Math.round(cv.width * (ws.h / ws.w));
          const tex = new THREE.CanvasTexture(cv);
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.anisotropy = quality.aniso;
          const mat = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.32, roughness: 0.85, metalness: 0 });
          l = { cv, tex, mat, key: "" };
          live.current.set(i, l);
          mesh.material = mat;
        }
        const a = ws.spec.p.address;
        const t = s.tokens[a];
        if (!t) return;
        const cc = candleCache.get(a);
        if (!cc && d < 22) {
          candleCache.set(a, { at: Date.now(), data: undefined as unknown as Candle[] });
          fetchCandles(a, "1h", 168).then((data) => { candleCache.set(a, { at: Date.now(), data }); live.current.forEach((x) => (x.key = "")); }).catch(() => candleCache.delete(a));
        } else if (cc && cc.data && Date.now() - cc.at > 300000) {
          cc.at = Date.now();
          fetchCandles(a, "1h", 168).then((data) => { candleCache.set(a, { at: Date.now(), data }); }).catch(() => {});
        }
        const key = `${t.marketCapUsd}|${t.holders}|${t.burned}|${s.details[a] ? 1 : 0}|${cc?.data?.length ?? -1}`;
        if (l.key !== key) {
          if (budget <= 0 && l.key !== "") return;
          if (l.key !== "") budget--;
          drawWall(l.cv, ws, t, s.details[a], cc?.data);
          l.tex.needsUpdate = true;
          l.key = key;
        }
      } else if (l && d > quality.wallFar) {
        l.tex.dispose();
        l.mat.dispose();
        live.current.delete(i);
        mesh.material = blank;
      }
    });
  });

  return (
    <>
      {walls.map((ws, i) => (
        <group key={i} position={ws.center} rotation={[0, ws.yaw, 0]}>
          {/* bronze case */}
          <mesh position={[0, 0, -0.045]} material={frameM}>
            <boxGeometry args={[ws.w + 0.08, ws.h + 0.08, 0.08]} />
          </mesh>
          <mesh ref={(r) => (faces.current[i] = r)} position={[0, 0, 0.0]} material={blank} userData={{ address: ws.spec.p.address, wing: ws.spec.p.wing }}>
            <planeGeometry args={[ws.w, ws.h]} />
          </mesh>
          {/* two slim feet to the floor */}
          {[-1, 1].map((sd) => (
            <mesh key={sd} position={[sd * (ws.w / 2 - 0.25), -(ws.center.y - ws.h / 2) / 2 - ws.h / 2, -0.045]} material={frameM}>
              <boxGeometry args={[0.06, ws.center.y - ws.h / 2, 0.06]} />
            </mesh>
          ))}
          <mesh position={[0, -ws.center.y + 0.02, -0.045]} material={frameM}>
            <boxGeometry args={[ws.w * 0.9, 0.04, 0.32]} />
          </mesh>
        </group>
      ))}
    </>
  );
}

