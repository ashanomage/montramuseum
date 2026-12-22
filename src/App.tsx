import { useProgress } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Bloom, EffectComposer, SMAA, ToneMapping, Vignette } from "@react-three/postprocessing";
import { ToneMappingMode } from "postprocessing";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { BurnRing, Moonbeam, Timeline } from "./scene/Atmosphere";
import { Exhibits, specsFor, type Spec } from "./scene/Exhibits";
import { InfoWalls, wallsFor, type WallSpec } from "./scene/InfoWalls";
import { EnvCapture, Warmup, Museum } from "./scene/Museum";
import { flyTo, nav, Player, type Layout } from "./scene/Player";
import { quality } from "./scene/quality";
import { getState, setState, useStore } from "./store";
import { ActionBar } from "./ui/ActionBar";
import { Catalogue } from "./ui/Catalogue";
import { MapView, type MapExhibit } from "./ui/MapView";
import { Directory } from "./ui/Directory";
import { Hud } from "./ui/Hud";
import { Intro } from "./ui/Intro";
import { Guard } from "./ui/Guard";
import { IndexBoards, boardObstacles, onBoardPick } from "./scene/IndexBoards";
import { IndexPanel } from "./ui/IndexPanel";
import { Checkout } from "./ui/Checkout";
import { Trade } from "./ui/Trade";
import { CartBar, ShopPrompt, Toasts } from "./ui/Desk";
import { lazy } from "react";
const ShopMode = lazy(() => import("./shop/ShopMode"));

const FILM = typeof location !== "undefined" && new URLSearchParams(location.search).has("film");
/** ?film=shop: frame-exact capture of the live shopper (Player + trolley run, the recorder steps the clock) */
const FILM_SHOP = FILM && new URLSearchParams(location.search).get("film") === "shop";

export default function App() {
  const [layout, setLayout] = useState<Layout | null>(null);
  const [scales, setScales] = useState<Record<string, number> | null>(null);
  const [built, setBuilt] = useState(false);
  // let the intro title play before the GPU starts compiling (the first compile can block the page for seconds)
  const [mount, setMount] = useState(false);
  const [lost, setLost] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setMount(true), 250);
    return () => clearTimeout(t);
  }, []);
  const placements = useStore((s) => s.placements);
  const catalogue = useStore((s) => s.catalogue);
  const warm = useStore((s) => s.warm);
  const montra = useStore((s) => s.placements.find((p) => p.wing === "rotunda")?.address);
  const montraTok = useStore((s) => (montra ? s.tokens[montra] : undefined));
  const onPick = useCallback((o: THREE.Object3D) => { if (!onBoardPick(o)) selectExhibit(o.userData.address, o.userData.wing); }, []);
  const entered = useStore((s) => s.entered);
  // the shopper and the trolley load behind the intro, so the visitor walks in already holding the trolley
  useEffect(() => { if (built && !FILM) import("./shop/ShopMode"); }, [built]);
  const [webgl] = useState(() => {
    try { return !!document.createElement("canvas").getContext("webgl2"); } catch { return false; }
  });

  useEffect(() => {
    Promise.all([fetch("/museum/layout.json").then((r) => r.json()), fetch("/museum/lightmaps.json").then((r) => r.json())]).then(([l, s]) => {
      setLayout(l);
      setScales(s);
    });
    if (!webgl) setState({ catalogue: true });
  }, [webgl]);

  const specs = useMemo<Spec[]>(() => (layout && placements.length ? specsFor(layout, placements) : []), [layout, placements]);
  const walls = useMemo<WallSpec[]>(() => wallsFor(specs), [specs]);
  const mapEx = useMemo<MapExhibit[]>(() => specs.map((s) => ({ address: s.p.address, wing: s.p.wing, x: s.pos.x, z: s.pos.z, kind: s.slot.kind })), [specs]);
  // braziers and info walls are solid: add them to the walkable plan
  const walkLayout = useMemo(() => {
    if (!layout) return null;
    const extra = specs.flatMap((s) => s.brazier.map((b) => ({ x0: b.x - 0.42 * s.bScale, z0: b.z - 0.42 * s.bScale, x1: b.x + 0.42 * s.bScale, z1: b.z + 0.42 * s.bScale })));
    const wallBoxes = walls.map((w) => {
      const hx = Math.abs(Math.cos(w.yaw)) * w.w / 2 + Math.abs(Math.sin(w.yaw)) * 0.2 + 0.3;
      const hz = Math.abs(Math.sin(w.yaw)) * w.w / 2 + Math.abs(Math.cos(w.yaw)) * 0.2 + 0.3;
      return { x0: w.center.x - hx, z0: w.center.z - hz, x1: w.center.x + hx, z1: w.center.z + hz };
    });
    return { ...layout, obstacles: [...layout.obstacles, ...extra, ...wallBoxes, ...boardObstacles()] };
  }, [layout, specs, walls]);

  return (
    <>
      {webgl && mount && layout && scales && walkLayout && (
        <Canvas
          className="stage"
          flat
          dpr={quality.dpr}
          gl={{ antialias: false, powerPreference: "high-performance", stencil: false, preserveDrawingBuffer: FILM }}
          frameloop={FILM || !warm ? "never" : "always"}
          camera={{ fov: innerWidth < innerHeight ? 78 : 62, near: 0.05, far: 220, position: [0, 1.62, 30] }}
          onCreated={(st) => {
            const gl = st.gl;
            // if the phone takes the GPU back, say so instead of leaving a frozen frame
            gl.domElement.addEventListener("webglcontextlost", (e) => { e.preventDefault(); setLost(true); });
            // production: reading shader info logs after each compile stalls the main thread until the GPU driver finishes
            gl.debug.checkShaderErrors = import.meta.env.DEV;
            (window as unknown as { __r3f: unknown }).__r3f = st;
            gl.outputColorSpace = THREE.SRGBColorSpace;
          }}
          aria-label="The Montra Museum, a walkable 3D gallery"
        >
          <color attach="background" args={["#020306"]} />
          <Suspense fallback={null}>
            <Museum scales={scales} onReady={() => setBuilt(true)} />
            <Timeline layout={layout} />
            <Moonbeam />
            {specs.length > 0 && <Exhibits specs={specs} />}
            {walls.length > 0 && <InfoWalls walls={walls} />}
            <BurnRing token={montraTok} />
            <Guard name="index boards" quiet><IndexBoards /></Guard>
            <EnvCapture when={FILM ? built && specs.length > 0 : warm} first={FILM} />
            {!FILM && <Warmup when={built && specs.length > 0 && walls.length > 0} />}
            <Archi />
          </Suspense>
          {FILM && !FILM_SHOP ? <FilmRig ready={built} /> : <Player layout={walkLayout} onPick={onPick} />}
          {FILM_SHOP && <ShopFilmRig ready={built} />}
          {entered && (!FILM || FILM_SHOP) && <Guard name="the shopper" quiet><Suspense fallback={null}><ShopMode layout={walkLayout} specs={specs} /></Suspense></Guard>}
          <Director specs={specs} walls={walls} />
          <EffectComposer multisampling={0} enableNormalPass={false}>
            <Bloom mipmapBlur intensity={0.65} luminanceThreshold={0.95} luminanceSmoothing={0.25} radius={0.75} />
            <ToneMapping mode={ToneMappingMode.AGX} />
            <Vignette offset={0.28} darkness={0.55} />
            <SMAA />
          </EffectComposer>
        </Canvas>
      )}
      <Progress />
      {FILM && <style>{FILM_SHOP ? ".hint,.minimap,.intro,.fade,.toasts,.shop-prompt,.live{display:none!important}" : ".hud-top,.caption,.hint,.minimap,.actions,.intro,.fade{display:none!important}"}</style>}
      <Guard name="Hud"><Hud /></Guard>
      <Guard name="ActionBar"><ActionBar /></Guard>
      {layout && <Guard name="the map"><MapView rooms={layout.rooms} exhibits={mapEx} /></Guard>}
      <Guard name="Directory"><Directory /></Guard>
      <Guard name="IndexPanel"><IndexPanel /></Guard>
      <Guard name="Checkout"><Checkout /></Guard>
      <Guard name="Trade"><Trade /></Guard>
      <Guard name="Toasts"><Toasts /></Guard>
      <Guard name="ShopPrompt"><ShopPrompt /></Guard>
      <Guard name="CartBar"><CartBar /></Guard>
      {catalogue && <Catalogue />}
      <Intro ready={built} />
      {lost && (
        <div className="lost" role="alert">
          <p>Your device paused the 3D view to save memory.</p>
          <button className="btn-gold" onClick={() => location.reload()}>Reopen the museum</button>
        </div>
      )}
    </>
  );
}

function Progress() {
  const { progress } = useProgress();
  useEffect(() => setState({ loadProgress: progress }), [progress]);
  return null;
}

/** Hands the architecture to the click raycaster. */
function Archi() {
  const { scene } = useThree();
  useEffect(() => {
    const t = setInterval(() => {
      const arch = scene.children.find((c) => c.type === "Group" && c.children.some((k) => /^R_/.test(k.name)));
      if (arch) {
        nav.architecture = arch;
        clearInterval(t);
      }
    }, 300);
    return () => clearInterval(t);
  }, [scene]);
  return null;
}

export function selectExhibit(address: string, wing?: string) {
  const s = getState();
  const p = s.placements.find((x) => x.address === address && (!wing || x.wing === wing)) ?? s.placements.find((x) => x.address === address) ?? null;
  setState({ selected: address, focus: p, goto: p ? { address, wing: p.wing, t: Date.now() } : null, directory: false });
}

/** Moves the camera to an exhibit (click, directory, map) or to a wing's door (map). */
function Director({ specs, walls }: { specs: Spec[]; walls: WallSpec[] }) {
  const { camera } = useThree();
  const goto = useStore((s) => s.goto);
  const gotoPoint = useStore((s) => s.gotoPoint);
  const travel = (to: THREE.Vector3, look: THREE.Vector3, from?: THREE.Vector3) => {
    if (nav.boomTarget > 0) {
      setState({ fading: true });
      setTimeout(() => {
        nav.body.set(to.x, nav.body.y, to.z);
        nav.walkTo = null;
        nav.faceYaw = Math.atan2(-(look.x - to.x), -(look.z - to.z));
        setTimeout(() => setState({ fading: false }), 160);
      }, 380);
      return;
    }
    if (camera.position.distanceTo(to) > 14) {
      // long trips: a quick fade, then arrive
      setState({ fading: true });
      setTimeout(() => {
        camera.position.copy(from ?? to);
        flyTo(camera, to, look, 1.1);
        setTimeout(() => setState({ fading: false }), 120);
      }, 380);
    } else flyTo(camera, to, look, 1.4);
  };
  useEffect(() => {
    if (!goto) return;
    const s = specs.find((x) => x.p.address === goto.address && x.p.wing === goto.wing);
    if (!s) return;
    const f = new THREE.Vector3(s.slot.face[0], 0, s.slot.face[2]);
    const ws = walls.filter((w) => w.spec === s);
    let to: THREE.Vector3, look: THREE.Vector3;
    if (s.slot.kind === "rotunda") {
      to = new THREE.Vector3(s.pos.x, 1.62, s.pos.z).addScaledVector(f, 7.4);
      look = new THREE.Vector3(s.pos.x, 1.95, s.pos.z);
    } else {
      // stand back far enough to read the whole wall, the medallion framed in its middle
      // stand back far enough that the whole wall fits the screen (phones in portrait need more room)
      const cam = camera as THREE.PerspectiveCamera;
      const hfov = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * cam.aspect);
      const back = ws[0] ? ws[0].spec.pos.distanceTo(new THREE.Vector3(ws[0].center.x, s.pos.y, ws[0].center.z)) : 1.3;
      const need = ws[0] ? (ws[0].w / 2 + 0.12) / Math.tan(hfov / 2) - back : 2.7;
      to = new THREE.Vector3(s.pos.x, 1.62, s.pos.z).addScaledVector(f, THREE.MathUtils.clamp(need, 2.7, 5.2));
      look = ws[0] ? ws[0].center.clone().lerp(s.center, 0.35) : s.center.clone();
    }
    travel(to, look, to.clone().addScaledVector(f, 1.2));
  }, [goto]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!gotoPoint) return;
    const to = new THREE.Vector3(gotoPoint.x, 1.62, gotoPoint.z);
    const look = to.clone().add(new THREE.Vector3(-Math.sin(gotoPoint.yaw), 0, -Math.cos(gotoPoint.yaw)).multiplyScalar(6));
    travel(to, look);
  }, [gotoPoint]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/** Film mode (?film): frame-exact capture for the launch film. The recorder sets the camera and the clock per frame. */
function FilmRig({ ready }: { ready: boolean }) {
  const st = useThree();
  const dataReady = useStore((s) => s.ready);
  useEffect(() => {
    if (dataReady) setState({ entered: true });
  }, [dataReady]);
  useEffect(() => {
    const cam = st.camera as THREE.PerspectiveCamera;
    (window as unknown as { __film: unknown }).__film = {
      ready: () => ready && getState().ready,
      frame: (p: number[], l: number[], t: number, fov = 50, q = 0.93) => {
        cam.position.set(p[0], p[1], p[2]);
        cam.fov = fov;
        cam.updateProjectionMatrix();
        cam.lookAt(l[0], l[1], l[2]);
        cam.updateMatrixWorld();
        st.advance(t);
        return st.gl.domElement.toDataURL("image/jpeg", q);
      },
      warm: (p: number[], l: number[], t: number, n: number) => {
        cam.position.set(p[0], p[1], p[2]);
        cam.lookAt(l[0], l[1], l[2]);
        for (let i = 0; i < n; i++) st.advance(t + i / 30);
      },
    };
  }, [st, ready]);
  return null;
}

/** Shop film mode: the recorder sets entered, then steps the clock one frame at a time and reads the canvas. */
type FilmText = { s: string; size: number; pos: number[]; rotY: number; rel?: boolean; yaw?: number; o: number; italic?: boolean };
type FilmCam = { pos: number[]; look: number[]; yaw?: number; fov?: number; world?: boolean };
function ShopFilmRig({ ready }: { ready: boolean }) {
  const st = useThree();
  const dataReady = useStore((s) => s.ready);
  useEffect(() => { if (dataReady) setState({ entered: true }); }, [dataReady]);
  useEffect(() => {
    (window as unknown as { __film: unknown }).__film = {
      ready: () => ready && getState().ready && !!(window as unknown as { __shop?: unknown }).__shop,
      step: (t: number, q = 0.93) => { st.advance(t); return st.gl.domElement.toDataURL("image/jpeg", q); },
      warm: (t: number, n: number) => { for (let i = 0; i < n; i++) st.advance(t + i / 30); },
    };
  }, [st, ready]);
  // lettering that stands in the room (occluded by the shopper): __film.texts = [{ s, size, pos, rotY, rel?, yaw?, o }] every frame
  const letters = useRef(new Map<string, THREE.Mesh>());
  useFrame(() => {
    const list = (window as unknown as { __film?: { texts?: FilmText[] } }).__film?.texts ?? [];
    letters.current.forEach((m) => (m.visible = false));
    for (const x of list) {
      let m = letters.current.get(x.s);
      if (!m) {
        const c = document.createElement("canvas"), g = c.getContext("2d")!, f = `${x.italic ? "italic " : ""}260px "Instrument Serif"`;
        g.font = f; c.width = Math.ceil(g.measureText(x.s).width) + 60; c.height = 340;
        g.font = f; g.letterSpacing = "-4px"; g.fillStyle = "#fff"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(x.s, c.width / 2, 175);
        const t = new THREE.CanvasTexture(c); t.anisotropy = 16; t.colorSpace = THREE.SRGBColorSpace;
        m = new THREE.Mesh(new THREE.PlaneGeometry(c.width / 260, c.height / 260), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, fog: false, color: new THREE.Color(1.55, 1.4, 1.12) }));
        m.renderOrder = 20; st.scene.add(m); letters.current.set(x.s, m);
      }
      const b = nav.body, y = x.yaw ?? 0, v = x.pos;
      if (x.rel) m.position.set(b.x + Math.cos(y) * v[0] - Math.sin(y) * v[2], v[1], b.z - Math.sin(y) * v[0] - Math.cos(y) * v[2]); else m.position.set(v[0], v[1], v[2]);
      m.rotation.set(0, x.rotY, 0); m.scale.setScalar(x.size); m.visible = x.o > 0.003; (m.material as THREE.MeshBasicMaterial).opacity = x.o;
    }
  }, 0.4);
  // the director's camera: __film.cam places it after the player has moved (rel = [right, up, ahead] of the shopper, along yaw)
  useFrame(() => {
    const c = (window as unknown as { __film?: { cam?: FilmCam } }).__film?.cam;
    if (!c) return;
    const cam = st.camera as THREE.PerspectiveCamera, b = nav.body, y = c.yaw ?? 0;
    const at = (v: number[]) => c.world ? new THREE.Vector3(v[0], v[1], v[2]) : new THREE.Vector3(b.x + Math.cos(y) * v[0] - Math.sin(y) * v[2], v[1], b.z - Math.sin(y) * v[0] - Math.cos(y) * v[2]);
    cam.position.copy(at(c.pos)); cam.up.set(0, 1, 0); cam.lookAt(at(c.look));
    if (c.fov && cam.fov !== c.fov) { cam.fov = c.fov; cam.updateProjectionMatrix(); }
    cam.updateMatrixWorld();
  }, 0.5);
  return null;
}
