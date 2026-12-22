// The building: Blender geometry + Cycles lightmaps, our materials on top, a planar reflection for the polished floor,
// and one environment capture taken inside the museum so brass and gold reflect the real rooms.
import { useGLTF } from "@react-three/drei";
import { setState } from "../store";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { archMaterial, brass, bronze, emissive, type Kind, type Reflect } from "./materials";
import { quality } from "./quality";

const BASE = "/museum/";
useGLTF.setDecoderPath("/draco/");

export type LightmapScales = Record<string, number>;
// per-room exposure: a museum at night, the rotunda moody under its dome, the galleries brighter for reading
const EXPOSURE: Record<string, number> = { rotunda: 0.55, vestibule: 0.85, hall: 0.7, east: 1, west: 1, ne: 1, nw: 1 };

export function useReflection(enabled: boolean) {
  const { size } = useThree();
  return useMemo<Reflect | null>(() => {
    if (!enabled) return null;
    const rt = new THREE.WebGLRenderTarget(Math.round(size.width * quality.reflRes), Math.round(size.height * quality.reflRes), {
      type: THREE.HalfFloatType,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      colorSpace: THREE.LinearSRGBColorSpace,
    });
    return { texture: rt.texture, matrix: new THREE.Matrix4(), strength: 0.6, rt } as Reflect & { rt: THREE.WebGLRenderTarget };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);
}

/** Textures decode off the main thread (createImageBitmap); Warmup waits on `texturesLoaded` before the first render. */
const pending: Promise<unknown>[] = [];
export const texturesLoaded = () => Promise.allSettled(pending);
function bitmapTex(url: string, flip: boolean, size?: number) {
  const t = new THREE.Texture();
  t.flipY = false; // ImageBitmaps are flipped at decode instead
  pending.push(
    fetch(url)
      .then((r) => r.blob())
      .then((b) => createImageBitmap(b, { imageOrientation: flip ? "flipY" : "none", premultiplyAlpha: "none", colorSpaceConversion: "none", ...(size ? { resizeWidth: size, resizeHeight: size, resizeQuality: "high" as const } : {}) }))
      .then((bm) => { t.image = bm; t.needsUpdate = true; }),
  );
  return t;
}
function loadTex(url: string, srgb: boolean, repeat = true) {
  const t = bitmapTex(url, true);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = quality.aniso;
  return t;
}

export function Museum({ scales, onReady }: { scales: LightmapScales; onReady: () => void }) {
  const gltf = useGLTF(BASE + "museum.glb");
  const { gl, scene, camera, size } = useThree();
  const reflect = useReflection(quality.reflections) as (Reflect & { rt: THREE.WebGLRenderTarget }) | null;
  const floors = useRef<THREE.Object3D[]>([]);

  const tex = useMemo(
    () => ({
      stone: loadTex("/tex/marble_01_Diffuse.jpg", true),
      plaster: loadTex("/tex/plastered_wall_04_Diffuse.jpg", true),
      wood: loadTex("/tex/smoked_walnut_veneer_Diffuse.jpg", true),
      leather: loadTex("/tex/brown_leather_Diffuse.jpg", true),
    }),
    [],
  );

  useEffect(() => {
    const lms: Record<string, THREE.Texture> = {};
    const lm = (room: string) => {
      if (!lms[room]) {
        const t = bitmapTex(`${BASE}lm_${room}.webp`, false, quality.lightmapSize < 4096 ? quality.lightmapSize : undefined);
        t.colorSpace = THREE.SRGBColorSpace;
        t.channel = 0;
        t.anisotropy = Math.min(4, quality.aniso);
        lms[room] = t;
      }
      return lms[room];
    };
    const cache: Record<string, THREE.Material> = {};
    const shared = {
      brass: brass(0.28),
      brassDetail: brass(0.22, 1.05),
      bronze: bronze(),
      emitWarm: emissive(0xffcf94, 7),
      emitPanel: emissive(0xffeedd, 1.5),
      glass: new THREE.MeshPhysicalMaterial({ color: 0xffffff, transparent: true, opacity: 0.1, roughness: 0.05 }),
    };
    floors.current = [];
    gltf.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      let top: THREE.Object3D = mesh;
      while (top.parent && top.parent !== gltf.scene) top = top.parent;
      const nm = top.name || mesh.name;
      const baked = nm.startsWith("R_");
      const room = nm.replace(/^[RD]_/, "").replace(/[._]\d+$/, "");
      const mname = ((mesh.material as THREE.Material).name || "").replace(/\.\d+$/, "");
      const kindOf: Record<string, Kind> = {
        M_floor: "floor", M_stone: "stone", M_plaster_dark: "plaster", M_ceiling: "ceiling", M_marble_black: "marbleBlack",
        M_marble_white: "marbleWhite", M_wood: "wood", M_leather: "leather", M_frame: "frame",
      };
      let mat: THREE.Material | undefined;
      if (mname === "M_brass") mat = baked ? shared.brass : shared.brassDetail;
      else if (mname === "M_bronze") mat = shared.bronze;
      else if (mname === "M_emit_warm") mat = shared.emitWarm;
      else if (mname === "M_emit_panel") mat = shared.emitPanel;
      else if (mname === "M_glass") mat = shared.glass;
      else if (kindOf[mname]) {
        const k = kindOf[mname];
        const key = k + "|" + (baked ? room : "-");
        mat = cache[key] ??= archMaterial({
          kind: k,
          lightMap: baked ? lm(room) : undefined,
          lmScale: (scales[room] ?? 4) * (EXPOSURE[room] ?? 1) * (k === "ceiling" ? 0.8 : 1),
          tex: { stone: k === "plaster" || k === "ceiling" ? tex.plaster : k === "wood" ? tex.wood : k === "leather" ? tex.leather : tex.stone },
          reflect: k === "floor" ? reflect : null,
        });
      }
      if (mat) mesh.material = mat;
      if (mname === "M_floor") floors.current.push(mesh);
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
    });
    gltf.scene.updateMatrixWorld(true);
    onReady();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gltf]);

  // planar reflection of everything above the floor (floor itself hidden while rendering the mirror)
  const mirror = useMemo(() => new THREE.PerspectiveCamera(), []);
  const bias = useMemo(() => new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1), []);
  useEffect(() => {
    if (!reflect) return;
    reflect.rt.setSize(Math.round(size.width * quality.reflRes * gl.getPixelRatio()), Math.round(size.height * quality.reflRes * gl.getPixelRatio()));
  }, [size, reflect, gl]);
  useFrame(() => {
    if (!reflect || !floors.current.length) return;
    const cam = camera as THREE.PerspectiveCamera;
    mirror.copy(cam);
    mirror.position.set(cam.position.x, -cam.position.y, cam.position.z);
    const dir = new THREE.Vector3();
    cam.getWorldDirection(dir);
    dir.y = -dir.y;
    mirror.up.set(0, -1, 0);
    mirror.lookAt(mirror.position.clone().add(dir));
    mirror.updateMatrixWorld();
    mirror.projectionMatrix.copy(cam.projectionMatrix);
    reflect.matrix.copy(bias).multiply(mirror.projectionMatrix).multiply(mirror.matrixWorldInverse);
    floors.current.forEach((f) => (f.visible = false));
    const prevTarget = gl.getRenderTarget();
    const prevXr = gl.xr.enabled;
    gl.xr.enabled = false;
    gl.setRenderTarget(reflect.rt);
    gl.clear();
    scene.userData.mirrorPass = true;
    gl.render(scene, mirror);
    scene.userData.mirrorPass = false;
    gl.setRenderTarget(prevTarget);
    gl.xr.enabled = prevXr;
    floors.current.forEach((f) => (f.visible = true));
  }, -1);

  return <primitive object={gltf.scene} />;
}

/** One cube capture inside the hall, turned into the scene's reflection environment. */
/** One cube capture inside the hall, turned into the scene's reflection environment. */
export function captureEnv(gl: THREE.WebGLRenderer, scene: THREE.Scene) {
  const rt = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType });
  const cube = new THREE.CubeCamera(0.1, 200, rt);
  cube.position.set(0, 3.2, -30);
  scene.add(cube);
  scene.userData.mirrorPass = true;
  cube.update(gl, scene);
  scene.userData.mirrorPass = false;
  scene.remove(cube);
  const pm = new THREE.PMREMGenerator(gl);
  const env = pm.fromCubemap(rt.texture).texture;
  const old = scene.environment;
  scene.environment = env;
  old?.dispose();
  scene.environmentIntensity = 1.0;
  rt.dispose();
  pm.dispose();
}

/** Takes the capture during play: `first` adds an early shot (film mode); otherwise one refresh once textures have landed. */
export function EnvCapture({ when, first = false }: { when: boolean; first?: boolean }) {
  const { gl, scene } = useThree();
  const shots = useRef(first ? 0 : 1);
  const t0 = useRef(0);
  useFrame(({ clock }) => {
    if (!when) return;
    if (!t0.current) t0.current = clock.elapsedTime;
    const age = clock.elapsedTime - t0.current;
    if (!((shots.current === 0 && age > 1.0) || (shots.current === 1 && age > 4.0))) return;
    shots.current++;
    captureEnv(gl, scene);
  });
  return null;
}

/**
 * Behind the intro: compile every shader with KHR_parallel_shader_compile (off the main thread), take the reflection
 * capture once, then mark the scene warm. Nothing renders before this, so the page never freezes after Enter appears.
 */
export function Warmup({ when }: { when: boolean }) {
  const { gl, scene, camera } = useThree();
  const started = useRef(false);
  useEffect(() => {
    if (!when || started.current) return;
    started.current = true;
    const cap = (ms: number) => new Promise((r) => setTimeout(r, ms));
    (async () => {
      // a same-sized placeholder environment, so swapping in the real capture does not recompile every material
      if (!scene.environment) {
        const pm = new THREE.PMREMGenerator(gl);
        scene.environment = pm.fromScene(new THREE.Scene(), 0, 0.1, 100, { size: 256 }).texture;
        pm.dispose();
      }
      await Promise.race([texturesLoaded(), cap(8000)]);
      // compile the variants actually used: the composer, mirror and cube capture all draw into linear half-float targets
      const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
      const prev = gl.getRenderTarget();
      gl.setRenderTarget(rt);
      try { await Promise.race([gl.compileAsync(scene, camera), cap(15000)]); } catch { /* render compiles what is left */ }
      gl.setRenderTarget(prev);
      rt.dispose();
      // upload textures one per task (instead of all inside the first render), so the intro keeps animating
      const seen = new Set<THREE.Texture>();
      scene.traverse((o) => {
        const ms = (o as THREE.Mesh).material;
        if (!ms) return;
        for (const m of Array.isArray(ms) ? ms : [ms])
          for (const v of Object.values(m as unknown as Record<string, unknown>)) if (v instanceof THREE.Texture && v.image) seen.add(v);
        const us = (m: unknown) => (m as { uniforms?: Record<string, { value: unknown }> }).uniforms;
        for (const m of Array.isArray(ms) ? ms : [ms]) for (const u of Object.values(us(m) ?? {})) if (u?.value instanceof THREE.Texture && u.value.image) seen.add(u.value);
      });
      for (const t of seen) { gl.initTexture(t); await cap(0); }
      await cap(30);
      captureEnv(gl, scene);
      try { await Promise.race([gl.compileAsync(scene, camera), cap(6000)]); } catch { /* idem */ }
      setState({ warm: true });
    })();
  }, [when, gl, scene, camera]);
  return null;
}

useGLTF.preload(BASE + "museum.glb");
