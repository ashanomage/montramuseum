// The collection in 3D: a struck gold medallion per token (its logo enamelled on the face), a brass placard with live
// numbers, a glass case for the Vault, a beam of light from above, and a brass brazier burning in proportion to how
// much of the token's supply has been burned. Repeated parts are instanced so 51 exhibits stay cheap.
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { burnedPct, WING_NAMES, type Detail, type Placement, type Token } from "../data";
import { useStore } from "../store";
import { GLSL_NOISE, brass } from "./materials";
import { nav, type Layout } from "./Player";
import { quality, reducedMotion } from "./quality";

type Slot = Layout["exhibits"][number];
export type Spec = {
  p: Placement;
  slot: Slot;
  pos: THREE.Vector3;       // plinth top centre
  yaw: number;              // local +z faces the visitor
  R: number;                // medallion radius
  center: THREE.Vector3;    // medallion centre (world)
  brazier: THREE.Vector3[]; // brazier positions (world, on the floor)
  bScale: number;
  plate: { w: number; h: number; local: THREE.Vector3 };
  beam: { from: THREE.Vector3; to: THREE.Vector3 } | null;
};

const ROOM_SPOT_H: Record<string, number> = { hall: 7.2, rotunda: 6.6, east: 5.6, west: 5.6, ne: 5.6, nw: 5.6 };

export function specsFor(layout: Layout, placements: Placement[]): Spec[] {
  const out: Spec[] = [];
  for (const p of placements) {
    const slot = layout.exhibits.find((e) => e.wing === p.wing && e.slot === p.slot);
    if (!slot) continue;
    const pos = new THREE.Vector3(slot.pos[0], slot.pos[1], slot.pos[2]);
    const f = new THREE.Vector3(slot.face[0], 0, slot.face[2]).normalize();
    const yaw = Math.atan2(f.x, f.z);
    const right = new THREE.Vector3(f.z, 0, -f.x);
    const kind = slot.kind;
    const R = kind === "rotunda" ? 0.95 : kind === "daily" ? 0.4 : kind === "vitrine" ? 0.25 : 0.27;
    const lift = kind === "rotunda" ? 1.15 : kind === "daily" ? 0.62 : kind === "vitrine" ? 0.43 : 0.5;
    const center = pos.clone().add(new THREE.Vector3(0, lift, 0));
    const half = slot.size / 2;
    let brazier: THREE.Vector3[];
    let bScale = 1;
    if (kind === "rotunda") {
      brazier = [-1, 1].map((s) => new THREE.Vector3(pos.x, 0, pos.z).addScaledVector(right, s * 2.95).addScaledVector(f, 0.9));
      bScale = 1.7;
    } else {
      brazier = [new THREE.Vector3(pos.x, 0, pos.z).addScaledVector(right, half + (kind === "daily" ? 0.75 : 0.62)).addScaledVector(f, 0.12)];
      bScale = kind === "daily" ? 1.2 : 1;
    }
    const plate = kind === "rotunda"
      ? { w: 0.95, h: 0.46, local: new THREE.Vector3(0, 0.64 - pos.y, 1.612) }
      : { w: Math.min(0.68, slot.size - 0.06), h: 0.4, local: new THREE.Vector3(0, -0.4, half + 0.004) };
    const sh = ROOM_SPOT_H[slot.room] ?? 5.6;
    const beam = kind === "rotunda" ? null : { from: new THREE.Vector3(pos.x + f.x * 1.4, sh, pos.z + f.z * 1.4), to: center.clone().add(new THREE.Vector3(0, -lift - 0.05, 0)) };
    out.push({ p, slot, pos, yaw, R, center, brazier, bScale, plate, beam });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ geometry
function coinGeometry() {
  const T = 0.13;   // thickness relative to radius
  const pts = [
    [0, -T / 2], [0.975, -T / 2], [1, -T / 2 + 0.02], [1, T / 2 - 0.02], [0.975, T / 2], [0.88, T / 2], [0.86, T / 2 - 0.028], [0, T / 2 - 0.028],
  ].map(([x, y]) => new THREE.Vector2(x, y)).reverse();
  const g = new THREE.LatheGeometry(pts, 96);
  g.rotateX(Math.PI / 2);
  g.computeVertexNormals();
  return { g, face: T / 2 - 0.028 };
}
function bowlGeometry() {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= 16; i++) {
    const a = (i / 16) * (Math.PI / 2);
    pts.push(new THREE.Vector2(Math.sin(a) * 0.21 + 0.001, -Math.cos(a) * 0.12));
  }
  pts.push(new THREE.Vector2(0.235, 0.0), new THREE.Vector2(0.235, 0.012), new THREE.Vector2(0.2, 0.012));
  const g = new THREE.LatheGeometry(pts, 48);
  g.computeVertexNormals();
  return g;
}

// ------------------------------------------------------------------------------------------------ canvases
function brassCanvas(c: CanvasRenderingContext2D, w: number, h: number) {
  const g = c.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, "#b89150");
  g.addColorStop(0.45, "#d8b46c");
  g.addColorStop(0.55, "#c9a25c");
  g.addColorStop(1, "#9c7740");
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  // brushed lines
  c.globalAlpha = 0.07;
  for (let y = 0; y < h; y += 2) {
    c.fillStyle = Math.random() > 0.5 ? "#fff3d6" : "#5a3f18";
    c.fillRect(0, y, w, 1);
  }
  c.globalAlpha = 1;
  c.strokeStyle = "rgba(60,40,15,0.55)";
  c.lineWidth = 3;
  c.strokeRect(10, 10, w - 20, h - 20);
}

function fitText(c: CanvasRenderingContext2D, s: string, maxW: number, font: (px: number) => string, start: number) {
  let px = start;
  c.font = font(px);
  const w = c.measureText(s).width;
  if (w > maxW) { px = Math.max(12, Math.floor((px * maxW) / w)); c.font = font(px); }
  while (c.measureText(s).width > maxW && px > 12) c.font = font(--px);
  return px;
}

export function drawPlacard(cv: HTMLCanvasElement, t: Token, rank: number, wing: string, kind: string) {
  // the plinth plate carries one thing, big: the name. Everything else is on the wall behind.
  const c = cv.getContext("2d")!;
  const W = cv.width, H = cv.height;
  brassCanvas(c, W, H);
  const ink = "#24180a";
  c.fillStyle = ink;
  c.textAlign = "center";
  c.textBaseline = "alphabetic";
  c.font = `500 ${H * 0.085}px "JetBrains Mono"`;
  c.fillText(`NO. ${String(rank).padStart(2, "0")}  ·  ${(WING_NAMES[wing] ?? "").toUpperCase()}`, W / 2, H * 0.2);
  const name = t.name || t.symbol;
  fitText(c, name, W * 0.86, (px) => `400 ${px}px "Instrument Serif"`, H * (kind === "rotunda" ? 0.5 : 0.46));
  c.fillText(name, W / 2, H * 0.66);
  c.font = `500 ${H * 0.1}px "JetBrains Mono"`;
  c.fillText(`$${t.symbol}`, W / 2, H * 0.86);
  c.textAlign = "left";
}

function fallbackLogo(t: Token) {
  const cv = document.createElement("canvas");
  cv.width = cv.height = 256;
  const c = cv.getContext("2d")!;
  c.fillStyle = "#16120d";
  c.fillRect(0, 0, 256, 256);
  c.fillStyle = "#d6b26a";
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.font = `400 ${t.symbol.length > 5 ? 54 : 80}px "Instrument Serif"`;
  c.fillText(t.symbol.slice(0, 8), 128, 132);
  const tx = new THREE.CanvasTexture(cv);
  tx.colorSpace = THREE.SRGBColorSpace;
  return tx;
}

export const logoCache = new Map<string, THREE.Texture>();
export function logoTexture(t: Token, onLoad: () => void) {
  const key = t.address;
  if (logoCache.has(key)) return logoCache.get(key)!;
  const fb = fallbackLogo(t);
  logoCache.set(key, fb);
  if (t.imageUrl) {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      // square-crop into a circle-friendly canvas so any aspect works
      const s = 512;
      const cv = document.createElement("canvas");
      cv.width = cv.height = s;
      const c = cv.getContext("2d")!;
      c.fillStyle = "#0d0b09";
      c.fillRect(0, 0, s, s);
      const k = Math.max(s / img.width, s / img.height);
      c.drawImage(img, (s - img.width * k) / 2, (s - img.height * k) / 2, img.width * k, img.height * k);
      const tx = new THREE.CanvasTexture(cv);
      tx.colorSpace = THREE.SRGBColorSpace;
      tx.anisotropy = 8;
      logoCache.set(key, tx);
      onLoad();
    };
    let proxied = false;
    img.onerror = () => {
      if (proxied || !t.imageUrl) return;
      proxied = true;
      img.src = "/api/img?u=" + encodeURIComponent(t.imageUrl);
    };
    img.src = t.imageUrl;
  }
  return fb;
}

// ------------------------------------------------------------------------------------------------ shaders
const flameVert = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const flameFrag = /* glsl */ `
uniform float uTime; uniform float uSeed; uniform float uPower; varying vec2 vUv;
${GLSL_NOISE}
void main(){
  vec2 uv = vUv;
  float t = uTime * 1.5 + uSeed * 10.0;
  vec2 q = vec2(uv.x - 0.5, uv.y);
  float n = mFbm(vec2(q.x * 3.2, q.y * 2.4 - t * 1.6) + uSeed);
  float n2 = mFbm(vec2(q.x * 7.0 + 3.0, q.y * 5.0 - t * 2.6));
  float width = mix(0.42, 0.02, pow(uv.y, 0.7)) * (0.75 + 0.5 * n);
  float x = abs(q.x + (n - 0.5) * 0.28 * uv.y);
  float body = smoothstep(width, width * 0.2, x);
  float fade = smoothstep(1.0, 0.2 + 0.35 * n2, uv.y) * smoothstep(0.0, 0.08, uv.y);
  float a = body * fade * (0.7 + 0.6 * n2);
  float heat = clamp(a * (1.55 - uv.y * 1.2), 0.0, 1.0);
  vec3 col = mix(vec3(0.75, 0.10, 0.015), vec3(1.0, 0.48, 0.10), smoothstep(0.1, 0.55, heat));
  col = mix(col, vec3(1.0, 0.74, 0.40), smoothstep(0.65, 1.0, heat));
  gl_FragColor = vec4(col * a * uPower * 1.7, a);
}`;

const beamFrag = /* glsl */ `
uniform float uTime; uniform float uI; varying vec2 vUv; varying vec3 vN; varying vec3 vV;
${GLSL_NOISE}
void main(){
  float edge = pow(abs(dot(normalize(vN), normalize(vV))), 1.6);
  float along = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.55, vUv.y);
  float dust = 0.75 + 0.5 * mFbm(vec2(vUv.x * 12.0, vUv.y * 6.0 - uTime * 0.05));
  float a = edge * along * dust * uI;
  gl_FragColor = vec4(vec3(1.0, 0.84, 0.62) * a, a);
}`;
const beamVert = /* glsl */ `varying vec2 vUv; varying vec3 vN; varying vec3 vV;
void main(){ vUv = uv; vec4 wp = modelMatrix * vec4(position, 1.0); vN = normalize(mat3(modelMatrix) * normal); vV = cameraPosition - wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp; }`;

// ------------------------------------------------------------------------------------------------ components
export function Exhibits({ specs }: { specs: Spec[] }) {
  const tokens = useStore((s) => s.tokens);
  const updatedAt = useStore((s) => s.updatedAt);
  const { camera } = useThree();
  const coin = useMemo(coinGeometry, []);
  const bowl = useMemo(bowlGeometry, []);
  const gold = useMemo(() => new THREE.MeshPhysicalMaterial({ color: new THREE.Color(1.0, 0.74, 0.36), metalness: 1, roughness: 0.2, clearcoat: 0.4, clearcoatRoughness: 0.15 }), []);
  const brassM = useMemo(() => brass(0.32), []);
  const bronzeM = useMemo(() => new THREE.MeshStandardMaterial({ color: new THREE.Color(0.22, 0.14, 0.08), metalness: 1, roughness: 0.48 }), []);
  const coalM = useMemo(() => new THREE.MeshStandardMaterial({ color: new THREE.Color(0.03, 0.02, 0.015), roughness: 0.9, emissive: new THREE.Color(0.9, 0.22, 0.04), emissiveIntensity: 0.55 }), []);
  const glassM = useMemo(() => new THREE.MeshPhysicalMaterial({ color: 0xffffff, transparent: true, opacity: 0.06, roughness: 0.02, metalness: 0, envMapIntensity: 0.9, depthWrite: false, side: THREE.DoubleSide }), []);

  // instanced parts
  const coins = useRef<THREE.InstancedMesh>(null!);
  const rods = useRef<THREE.InstancedMesh>(null!);
  const bases = useRef<THREE.InstancedMesh>(null!);
  const legs = useRef<THREE.InstancedMesh>(null!);
  const bowls = useRef<THREE.InstancedMesh>(null!);
  const coals = useRef<THREE.InstancedMesh>(null!);
  const glass = useRef<THREE.InstancedMesh>(null!);
  const braziers = useMemo(() => specs.flatMap((s) => s.brazier.map((b) => ({ s, b }))), [specs]);
  const vitrines = useMemo(() => specs.filter((s) => s.slot.kind === "vitrine"), [specs]);

  useLayoutEffect(() => {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    specs.forEach((s, i) => {
      q.setFromEuler(e.set(0, s.yaw, 0));
      coins.current.setMatrixAt(i, m.compose(s.center, q, new THREE.Vector3(s.R, s.R, s.R)));
      const rodH = s.center.y - s.R - s.pos.y + 0.02;
      rods.current.setMatrixAt(i, m.compose(new THREE.Vector3(s.pos.x, s.pos.y + rodH / 2, s.pos.z), q, new THREE.Vector3(s.R * 0.05, rodH, s.R * 0.05)));
      bases.current.setMatrixAt(i, m.compose(new THREE.Vector3(s.pos.x, s.pos.y + 0.012, s.pos.z), q, new THREE.Vector3(s.R * 0.45, 0.024, s.R * 0.32)));
    });
    [coins, rods, bases].forEach((r) => (r.current.instanceMatrix.needsUpdate = true));
    braziers.forEach(({ s, b }, i) => {
      const k = s.bScale;
      bowls.current.setMatrixAt(i, m.compose(new THREE.Vector3(b.x, 0.92 * k, b.z), q.identity(), new THREE.Vector3(k, k, k)));
      coals.current.setMatrixAt(i, m.compose(new THREE.Vector3(b.x, 0.905 * k, b.z), q.setFromEuler(e.set(-Math.PI / 2, 0, 0)), new THREE.Vector3(0.2 * k, 0.2 * k, 1)));
      for (let l = 0; l < 3; l++) {
        const a = (l / 3) * Math.PI * 2 + 0.4;
        const top = new THREE.Vector3(b.x + Math.cos(a) * 0.12 * k, 0.82 * k, b.z + Math.sin(a) * 0.12 * k);
        const foot = new THREE.Vector3(b.x + Math.cos(a) * 0.26 * k, 0, b.z + Math.sin(a) * 0.26 * k);
        const mid = top.clone().add(foot).multiplyScalar(0.5);
        const dir = top.clone().sub(foot);
        const len = dir.length();
        q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
        legs.current.setMatrixAt(i * 3 + l, m.compose(mid, q, new THREE.Vector3(0.014 * k, len, 0.014 * k)));
      }
    });
    [bowls, coals, legs].forEach((r) => (r.current.instanceMatrix.needsUpdate = true));
    vitrines.forEach((s, i) => {
      glass.current.setMatrixAt(i, m.compose(new THREE.Vector3(s.pos.x, s.pos.y + 0.46, s.pos.z), q.setFromEuler(e.set(0, s.yaw, 0)), new THREE.Vector3(0.74, 0.92, 0.74)));
    });
    glass.current.instanceMatrix.needsUpdate = true;
  }, [specs, braziers, vitrines]);

  // pick targets (invisible boxes) for clicking an exhibit
  const picks = useMemo(() => specs.map((s) => {
    const h = s.center.y + s.R + 0.1;
    const w = Math.max(s.slot.size, s.R * 2 + 0.2);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), new THREE.MeshBasicMaterial());
    mesh.position.set(s.pos.x, h / 2, s.pos.z);
    mesh.rotation.y = s.yaw;
    mesh.visible = false;
    mesh.userData.address = s.p.address;
    mesh.userData.wing = s.p.wing;
    mesh.updateMatrixWorld();
    return mesh;
  }), [specs]);
  useEffect(() => {
    nav.pickTargets = [...picks, ...nav.pickTargets.filter((o) => o.userData.index || o.userData.desk || o.userData.keep)];
  }, [picks]);

  return (
    <group>
      <instancedMesh ref={coins} args={[coin.g, gold, specs.length]} />
      <instancedMesh ref={rods} args={[new THREE.CylinderGeometry(1, 1, 1, 16), brassM, specs.length]} />
      <instancedMesh ref={bases} args={[new THREE.BoxGeometry(1, 1, 1), brassM, specs.length]} />
      <instancedMesh ref={bowls} args={[bowl, bronzeM, braziers.length]} />
      <instancedMesh ref={coals} args={[new THREE.CircleGeometry(1, 32), coalM, braziers.length]} />
      <instancedMesh ref={legs} args={[new THREE.CylinderGeometry(1, 1, 1, 8), bronzeM, braziers.length * 3]} />
      <instancedMesh ref={glass} args={[new THREE.BoxGeometry(1, 1, 1), glassM, Math.max(1, vitrines.length)]} renderOrder={5} />
      {picks.map((m) => <primitive key={m.uuid} object={m} />)}
      {specs.map((s) => (
        <ExhibitFace key={s.p.wing + ":" + s.slot.slot} s={s} token={tokens[s.p.address]} faceZ={coin.face} updatedAt={updatedAt} />
      ))}
      <Flames braziers={braziers} tokens={tokens} camera={camera} />
      {quality.beams && <Beams specs={specs} />}
      {quality.embers && <Embers braziers={braziers} tokens={tokens} />}
      <FireLights braziers={braziers} tokens={tokens} />
      <KeyLights specs={specs} />
    </group>
  );
}

function ExhibitFace({ s, token, faceZ, updatedAt }: { s: Spec; token?: Token; faceZ: number; updatedAt: number }) {
  const logoRef = useRef<THREE.MeshPhysicalMaterial>(null!);
  const plateCanvas = useMemo(() => {
    const cv = document.createElement("canvas");
    cv.width = 1024;
    cv.height = Math.round(cv.width * (s.plate.h / s.plate.w));
    return cv;
  }, [s]);
  const plateTex = useMemo(() => {
    const t = new THREE.CanvasTexture(plateCanvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }, [plateCanvas]);
  const logo = useMemo(() => (token ? logoTexture(token, () => { if (logoRef.current) { const tx = logoCache.get(token.address)!; logoRef.current.map = tx; logoRef.current.emissiveMap = tx; logoRef.current.needsUpdate = true; } }) : null), [token?.address]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!token) return;
    drawPlacard(plateCanvas, token, s.p.rank, s.p.wing, s.slot.kind);
    plateTex.needsUpdate = true;
  }, [token, updatedAt, plateCanvas, plateTex, s]);

  const group = useRef<THREE.Group>(null!);
  const disc = useRef<THREE.Mesh>(null!);
  // a re-rank put another token in this slot: the enamel closes like an iris and opens on the newcomer
  const swap = useRef({ from: token?.address, t: 1 });
  if (token && swap.current.from !== token.address) { swap.current = { from: token.address, t: swap.current.from ? 0 : 1 }; }
  useFrame(({ clock }, dt) => {
    if (!group.current) return;
    const sw = swap.current;
    if (sw.t < 1) {
      sw.t = Math.min(1, sw.t + dt / (reducedMotion ? 0.01 : 1.6));
      const k = sw.t < 0.5 ? 1 - (sw.t / 0.5) ** 2 : 1 - (1 - (sw.t - 0.5) / 0.5) ** 3;
      disc.current?.scale.setScalar(Math.max(0.001, k));
    }
    if (reducedMotion) return;
    // the medallion turns a few degrees, slowly, to catch the light
    group.current.rotation.y = s.yaw + Math.sin(clock.elapsedTime * 0.25 + s.pos.x) * 0.14;
  });
  if (!token) return null;
  const R = s.R;
  return (
    <>
      <group ref={group} position={s.center} rotation={[0, s.yaw, 0]}>
        <mesh ref={disc} position={[0, 0, faceZ * R + 0.0015]}>
          <circleGeometry args={[R * 0.86, 64]} />
          <meshPhysicalMaterial ref={logoRef} map={logo} emissiveMap={logo} emissive={0xffffff} emissiveIntensity={0.07} roughness={0.42} metalness={0} clearcoat={1} clearcoatRoughness={0.06} envMapIntensity={0.7} />
        </mesh>
      </group>
      <group position={[s.pos.x, s.pos.y, s.pos.z]} rotation={[0, s.yaw, 0]}>
        <mesh position={s.plate.local}>
          <planeGeometry args={[s.plate.w, s.plate.h]} />
          <meshStandardMaterial map={plateTex} emissiveMap={plateTex} emissive={0xffffff} emissiveIntensity={0.22} metalness={0.45} roughness={0.4} envMapIntensity={1.2} />
        </mesh>
      </group>
    </>
  );
}

function flameScale(t?: Token) {
  if (!t) return 0.3;
  const b = burnedPct(t);
  if (b <= 0) return 0;
  return 0.32 + 0.68 * Math.min(1, Math.log10(1 + b) / Math.log10(101));
}

function Flames({ braziers, tokens, camera }: { braziers: { s: Spec; b: THREE.Vector3 }[]; tokens: Record<string, Token>; camera: THREE.Camera }) {
  const geo = useMemo(() => new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), []);
  const mats = useMemo(() => braziers.map((_, i) => new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uSeed: { value: i * 1.37 }, uPower: { value: 1 } },
    vertexShader: flameVert, fragmentShader: flameFrag, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  })), [braziers]);
  const refs = useRef<(THREE.Mesh | null)[]>([]);
  useFrame(({ clock }) => {
    braziers.forEach(({ s, b }, i) => {
      const m = refs.current[i];
      if (!m) return;
      const d = camera.position.distanceTo(b);
      const sc = flameScale(tokens[s.p.address]);
      m.visible = sc > 0 && d < 32;
      if (!m.visible) return;
      mats[i].uniforms.uTime.value = reducedMotion ? 3 : clock.elapsedTime;
      m.rotation.y = Math.atan2(camera.position.x - b.x, camera.position.z - b.z);
    });
  });
  return (
    <>
      {braziers.map(({ s, b }, i) => {
        const sc = flameScale(tokens[s.p.address]) * s.bScale;
        return (
          <mesh key={i} ref={(r) => (refs.current[i] = r)} geometry={geo} material={mats[i]} position={[b.x, 0.9 * s.bScale, b.z]} scale={[0.62 * sc, 0.95 * sc, 1]} renderOrder={6} />
        );
      })}
    </>
  );
}

function Embers({ braziers, tokens }: { braziers: { s: Spec; b: THREE.Vector3 }[]; tokens: Record<string, Token> }) {
  const N = 18;
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const pos: number[] = [], seed: number[] = [], pw: number[] = [];
    braziers.forEach(({ s, b }) => {
      const sc = flameScale(tokens[s.p.address]) * s.bScale;
      const n = sc > 0.45 ? N : Math.round(N * sc * 0.6);
      for (let i = 0; i < n; i++) {
        pos.push(b.x, 0.95 * s.bScale, b.z);
        seed.push(Math.random() * 100);
        pw.push(sc);
      }
    });
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("aSeed", new THREE.Float32BufferAttribute(seed, 1));
    g.setAttribute("aPow", new THREE.Float32BufferAttribute(pw, 1));
    return g;
  }, [braziers]); // eslint-disable-line react-hooks/exhaustive-deps
  const mat = useMemo(() => new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */ `attribute float aSeed; attribute float aPow; uniform float uTime; varying float vA;
      void main(){ float life = fract(uTime * (0.22 + fract(aSeed) * 0.2) + aSeed);
        vec3 p = position + vec3(sin(aSeed * 7.0 + uTime * 1.3) * 0.08 * life, life * (0.9 + aPow), cos(aSeed * 3.0 + uTime) * 0.08 * life);
        vA = (1.0 - life) * smoothstep(0.0, 0.1, life);
        vec4 mv = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = (14.0 / -mv.z) * (0.6 + fract(aSeed * 3.1)); }`,
    fragmentShader: /* glsl */ `varying float vA; void main(){ float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.0, d) * vA;
      gl_FragColor = vec4(vec3(1.6, 0.6, 0.15) * a, a); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }), []);
  useFrame(({ clock }) => (mat.uniforms.uTime.value = reducedMotion ? 0 : clock.elapsedTime));
  return <points geometry={geo} material={mat} renderOrder={7} frustumCulled={false} />;
}

function Beams({ specs }: { specs: Spec[] }) {
  const mat = useMemo(() => new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uI: { value: 0.05 } }, vertexShader: beamVert, fragmentShader: beamFrag,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  }), []);
  useFrame(({ clock }) => (mat.uniforms.uTime.value = clock.elapsedTime));
  const beams = useMemo(() => specs.filter((s) => s.beam).map((s) => {
    const { from, to } = s.beam!;
    const dir = to.clone().sub(from);
    const len = dir.length();
    const g = new THREE.CylinderGeometry(0.06, Math.max(0.42, s.slot.size * 0.55), len, 32, 1, true);
    g.translate(0, -len / 2, 0);
    const m = new THREE.Mesh(g, mat);
    m.position.copy(from);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir.normalize());
    m.renderOrder = 4;
    return m;
  }), [specs, mat]);
  return <>{beams.map((m) => <primitive key={m.uuid} object={m} />)}</>;
}

/** Two real lights that follow the two fires nearest the visitor, flickering. */
function FireLights({ braziers, tokens }: { braziers: { s: Spec; b: THREE.Vector3 }[]; tokens: Record<string, Token> }) {
  const a = useRef<THREE.PointLight>(null!);
  const b = useRef<THREE.PointLight>(null!);
  const { camera } = useThree();
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const near = braziers
      .map((x) => ({ x, d: x.b.distanceTo(camera.position), sc: flameScale(tokens[x.s.p.address]) * x.s.bScale }))
      .filter((n) => n.sc > 0)
      .sort((p, q) => p.d - q.d)
      .slice(0, 2);
    [a, b].forEach((r, i) => {
      const n = near[i];
      if (!r.current) return;
      if (!n) { r.current.intensity = 0; return; }
      r.current.position.set(n.x.b.x, 1.15 * n.x.s.bScale, n.x.b.z);
      const fl = reducedMotion ? 1 : 0.82 + 0.12 * Math.sin(t * 13 + i * 3) + 0.08 * Math.sin(t * 23.7 + i);
      r.current.intensity = 2.2 * n.sc * fl * (n.x.s.bScale > 1.5 ? 3 : 1);
      r.current.distance = 3.2 * n.x.s.bScale;
    });
  });
  return (
    <>
      <pointLight ref={a} color={new THREE.Color(1, 0.55, 0.22)} decay={2} />
      <pointLight ref={b} color={new THREE.Color(1, 0.55, 0.22)} decay={2} />
    </>
  );
}

/** Four real spotlights that follow the four exhibits nearest the visitor, so the gold and enamel catch real light. */
function KeyLights({ specs }: { specs: Spec[] }) {
  const N = 4;
  const lights = useRef<(THREE.SpotLight | null)[]>([]);
  const targets = useMemo(() => Array.from({ length: N }, () => new THREE.Object3D()), []);
  const { camera } = useThree();
  const tmp = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    const near = specs
      .map((s) => ({ s, d: s.center.distanceTo(camera.position) }))
      .filter((n) => n.d < 22)
      .sort((a, b) => a.d - b.d)
      .slice(0, N);
    for (let i = 0; i < N; i++) {
      const L = lights.current[i];
      if (!L) continue;
      const n = near[i];
      if (!n) { L.intensity = 0; continue; }
      const s = n.s;
      const big = s.slot.kind === 'rotunda';
      const from = s.beam ? s.beam.from : tmp.copy(s.center).add(new THREE.Vector3(s.slot.face[0] * 5, 6, s.slot.face[2] * 5));
      L.position.copy(from);
      targets[i].position.copy(s.center);
      targets[i].updateMatrixWorld();
      L.angle = big ? 0.32 : 0.16;
      L.penumbra = 0.7;
      // fade in with proximity so switching lights never pops
      const k = THREE.MathUtils.clamp((22 - n.d) / 6, 0, 1);
      L.intensity = (big ? 650 : 300) * k;
    }
  });
  return (
    <>
      {targets.map((t, i) => <primitive key={'t' + i} object={t} />)}
      {targets.map((t, i) => (
        <spotLight key={i} ref={(r) => (lights.current[i] = r)} target={t} color={new THREE.Color(1, 0.88, 0.72)} decay={2} distance={0} />
      ))}
    </>
  );
}

export type { Detail };
