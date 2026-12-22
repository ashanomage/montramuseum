// Air: the moonbeam through the oculus with dust turning in it, the burn ring around MONTRA's plinth, and the timeline
// panels in the entrance gallery (canvas-drawn, with the site's live totals on the last one).
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { burnedPct, shownBurned, int, tokenAmt, usdShort, type Stats, type Token } from "../data";
import { useStore } from "../store";
import { GLSL_NOISE } from "./materials";
import type { Layout } from "./Player";
import { quality, reducedMotion } from "./quality";

// Moon direction from the Blender sun (rotation 14 deg about X, -6 deg about Y), in three.js space.
const MOON = new THREE.Vector3(0.1, -0.97, -0.24).normalize();
const OCULUS = new THREE.Vector3(0, 24.0, 0);

export function Moonbeam() {
  const len = OCULUS.y / -MOON.y;
  const mat = useMemo(() => new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */ `varying vec2 vUv; varying vec3 vN; varying vec3 vV; void main(){ vUv = uv; vec4 wp = modelMatrix * vec4(position,1.0);
      vN = normalize(mat3(modelMatrix) * normal); vV = cameraPosition - wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: /* glsl */ `uniform float uTime; varying vec2 vUv; varying vec3 vN; varying vec3 vV; ${GLSL_NOISE}
      void main(){ float edge = pow(abs(dot(normalize(vN), normalize(vV))), 2.2);
        float streak = 0.55 + 0.6 * mFbm(vec2(vUv.x * 18.0, vUv.y * 2.0 + uTime * 0.02));
        float along = smoothstep(0.0, 0.12, vUv.y) * (0.35 + 0.65 * vUv.y);
        float a = edge * streak * along * 0.075;
        gl_FragColor = vec4(vec3(0.70, 0.80, 1.0) * a, a); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  }), []);
  const mesh = useMemo(() => {
    const g = new THREE.CylinderGeometry(2.2, 2.45, len, 48, 1, true);
    g.translate(0, -len / 2, 0);
    const m = new THREE.Mesh(g, mat);
    m.position.copy(OCULUS);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), MOON);
    m.renderOrder = 3;
    return m;
  }, [len, mat]);
  // dust motes drifting inside the beam
  const dust = useMemo(() => {
    const n = quality.mobile ? 320 : 700;
    const pos = new Float32Array(n * 3), seed = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = Math.random() * 0.92 + 0.04;
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * 2.2;
      const p = OCULUS.clone().addScaledVector(MOON, len * t);
      pos[i * 3] = p.x + Math.cos(a) * r;
      pos[i * 3 + 1] = p.y;
      pos[i * 3 + 2] = p.z + Math.sin(a) * r;
      seed[i] = Math.random() * 100;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
    const m = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader: /* glsl */ `attribute float aSeed; uniform float uTime; varying float vA;
        void main(){ vec3 p = position + vec3(sin(uTime * 0.11 + aSeed) * 0.25, sin(uTime * 0.07 + aSeed * 2.0) * 0.35, cos(uTime * 0.09 + aSeed) * 0.25);
          vec4 mv = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mv;
          vA = 0.35 + 0.65 * abs(sin(uTime * 0.4 + aSeed * 5.0)); gl_PointSize = clamp(5.0 / -mv.z, 0.6, 4.0); }`,
      fragmentShader: /* glsl */ `varying float vA; void main(){ float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.1, d) * vA * 0.55;
        gl_FragColor = vec4(vec3(0.85, 0.9, 1.0) * a, a); }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const pts = new THREE.Points(g, m);
    pts.frustumCulled = false;
    pts.renderOrder = 3;
    return pts;
  }, [len]);
  useFrame(({ clock }) => {
    const t = reducedMotion ? 0 : clock.elapsedTime;
    mat.uniforms.uTime.value = t;
    (dust.material as THREE.ShaderMaterial).uniforms.uTime.value = t;
  });
  return (
    <>
      <primitive object={mesh} />
      <primitive object={dust} />
    </>
  );
}

/** Engraved ring on the marble step around MONTRA: how much of it has been burned, live. */
export function BurnRing({ token }: { token?: Token }) {
  const cv = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = c.height = quality.ringSize;
    return c;
  }, []);
  const tex = useMemo(() => {
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = quality.aniso * 2;
    return t;
  }, [cv]);
  useEffect(() => {
    if (!token) return;
    const c = cv.getContext("2d")!;
    c.setTransform(cv.width / 2048, 0, 0, cv.width / 2048, 0, 0);
    c.clearRect(0, 0, 2048, 2048);
    const pct = burnedPct(token);
    const gone = tokenAmt(shownBurned(token));
    const s = `${pct.toFixed(2)}% OF ALL MONTRA EVER MADE HAS BEEN BURNED   ·   ${int(gone)} MONTRA, GONE FOR GOOD   ·   `;
    c.fillStyle = "rgba(122, 92, 44, 0.95)";
    c.font = '500 40px "JetBrains Mono"';
    c.textAlign = "center";
    c.textBaseline = "middle";
    const R = 1024 * (1.83 / 2.06);
    const circ = 2 * Math.PI * R;
    let text = s;
    while (c.measureText(text + s).width < circ * 0.98) text += s;
    const total = c.measureText(text).width;
    let a = 0;
    c.save();
    c.translate(1024, 1024);
    for (const ch of text) {
      const w = c.measureText(ch).width * (circ / total);
      a -= w / 2 / R;
      c.save();
      c.rotate(a);
      c.translate(0, R);
      c.fillText(ch, 0, 0);
      c.restore();
      a -= w / 2 / R;
    }
    c.restore();
    tex.needsUpdate = true;
  }, [token, cv, tex]);
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.1615, 0]} renderOrder={2}>
      <planeGeometry args={[4.12, 4.12]} />
      <meshStandardMaterial map={tex} transparent metalness={0.8} roughness={0.35} depthWrite={false} polygonOffset polygonOffsetFactor={-2} />
    </mesh>
  );
}

// ------------------------------------------------------------------------------------------------ the timeline
type Entry = { when: string; title: string; body: string; live?: (s: Stats | null) => string[] };
export const TIMELINE: Entry[] = [
  { when: "10 NOV 2026", title: "The house opens.", body: "MONTRA launches on Elysium. On day one it trades up to a $7.3M market cap." },
  { when: "16 – 21 NOV", title: "They said it was over.", body: "“Everyone is calling Elysium dead.” MONTRA falls 77% to a $1.67M bottom on 21 November." },
  { when: "22 NOV", title: "Keep driving forward.", body: "Founder spinor on MCG: building products during down times is the most important thing." },
  { when: "23 NOV", title: "First on Hyperliquid.", body: "MONTRA becomes the first Elysium token to trade on Hyperliquid spot." },
  { when: "26 NOV", title: "Spin the flywheel.", body: "A new all-time high at a $13M market cap." },
  { when: "1 DEC", title: "$36.4M.", body: "The all-time high: about 22 times off the bottom, in ten days." },
  { when: "DEC 2026", title: "Shipping season.", body: "Staking. Add liquidity, eleven hours after a holder asked for it. Composites: many tokens, one share." },
  {
    when: "TODAY · LIVE", title: "The house of all launches.", body: "",
    live: (s) => s ? [
      `${int(s.tokensLaunched)} tokens launched`,
      `${usdShort(s.volumeUsd)} traded`,
      `${usdShort(s.feesUsd)} in fees`,
      `${int(s.holders)} holder positions`,
    ] : ["Reading the live totals…"],
  },
];

function wrap(c: CanvasRenderingContext2D, s: string, maxW: number) {
  const words = s.split(" ");
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const t = line ? line + " " + w : w;
    if (c.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t;
  }
  if (line) lines.push(line);
  return lines;
}

function drawPanel(cv: HTMLCanvasElement, e: Entry, i: number, stats: Stats | null) {
  const c = cv.getContext("2d")!;
  const W = cv.width, H = cv.height;
  const g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, "#14110e");
  g.addColorStop(1, "#0b0908");
  c.fillStyle = g;
  c.fillRect(0, 0, W, H);
  const m = W * 0.09;
  c.fillStyle = "#6B6560";
  c.font = '500 22px "JetBrains Mono"';
  c.fillText(`${String(i + 1).padStart(2, "0")} / ${String(TIMELINE.length).padStart(2, "0")}`, m, H * 0.12);
  c.fillStyle = "#D6B26A";
  c.font = '500 34px "JetBrains Mono"';
  c.fillText(e.when, m, H * 0.24);
  c.fillStyle = "#D6B26A";
  c.fillRect(m, H * 0.28, 64, 2);
  c.fillStyle = "#F2F2F2";
  c.font = '400 96px "Instrument Serif"';
  const tl = wrap(c, e.title, W - 2 * m);
  tl.forEach((l, k) => c.fillText(l, m, H * 0.42 + k * 92));
  const y0 = H * 0.42 + tl.length * 92 + 10;
  c.fillStyle = "#B0B4BA";
  c.font = '400 34px "Inter"';
  if (e.live) {
    c.font = '500 36px "JetBrains Mono"';
    e.live(stats).forEach((l, k) => {
      c.fillStyle = k === 0 ? "#F2F2F2" : "#B0B4BA";
      c.fillText(l, m, y0 + k * 56);
    });
  } else {
    wrap(c, e.body, W - 2 * m).forEach((l, k) => c.fillText(l, m, y0 + k * 48));
  }
  c.fillStyle = "#3a332c";
  c.fillRect(m, H * 0.9, W - 2 * m, 1);
  c.fillStyle = "#6B6560";
  c.font = '500 20px "JetBrains Mono"';
  c.fillText("THE MONTRA MUSEUM  ·  A TIMELINE", m, H * 0.94);
}

export function Timeline({ layout }: { layout: Layout }) {
  const stats = useStore((s) => s.stats);
  const panels = useMemo(() => layout.panels.slice(0, TIMELINE.length).map((p, i) => {
    const cv = document.createElement("canvas");
    cv.width = 1152;
    cv.height = Math.round(1152 * (p.h / p.w));
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return { p, cv, t, i };
  }), [layout]);
  useEffect(() => {
    panels.forEach(({ cv, t, i }) => {
      drawPanel(cv, TIMELINE[i], i, stats);
      t.needsUpdate = true;
    });
  }, [panels, stats]);
  return (
    <>
      {panels.map(({ p, t, i }) => (
        <mesh key={i} position={p.pos as [number, number, number]} rotation={[0, Math.atan2(p.face[0], p.face[2]), 0]}>
          <planeGeometry args={[p.w - 0.1, p.h - 0.1]} />
          <meshStandardMaterial map={t} roughness={0.6} emissive={0xffffff} emissiveMap={t} emissiveIntensity={0.28} />
        </mesh>
      ))}
    </>
  );
}
