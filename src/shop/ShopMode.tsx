// Shopping mode: the visitor becomes a gentleman in a navy suit pushing a brass-and-walnut museum trolley. Walk up to an exhibit,
// grab its token (a struck coin, its logo on both faces) and toss it into the trolley, where it settles on the pile and
// jostles as you push. The trolley is the basket: what's in it goes to the checkout desk.
//
// Built for steadiness: the trolley is held rigidly in the shopper's hands (no chasing, no swinging), it is parked where
// you let go of it, and you walk back to it after a grab. The coins live in the trolley's own frame on a fixed pile, with
// springs for the drop and the jostle, so nothing can fall out, jitter or teleport. Five draw calls for the trolley.
// Loaded only when someone presses "Shop".
import { useGLTF } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { clone as skClone } from "three/examples/jsm/utils/SkeletonUtils.js";
import { addToCart } from "../cart/cart";
import { getState, setState, toast, useStore } from "../store";
import type { Spec } from "../scene/Exhibits";
import { logoCache, logoTexture } from "../scene/Exhibits";
import { DESK } from "../scene/IndexBoards";
import { makeWalkable, nav, type Layout } from "../scene/Player";
import { quality, reducedMotion } from "../scene/quality";

useGLTF.preload("/shop/gentleman.glb");
useGLTF.preload("/shop/moves.glb");

// the trolley in its own frame: +z is the way it is pushed (away from the shopper); the handle is at z = HANDLE_Z
const BASKET = { w: 0.66, d: 0.54, h: 0.24, floor: 0.66, cz: 0.08 };
const HANDLE_Z = -0.5, HANDLE_Y = 1.12;
const COIN = { r: 0.085, t: 0.015 };
/** The shopper's hands sit this far in front of the body: the handle goes there. */
const HAND_REACH = 0.38;
const CART_DIST = HAND_REACH - HANDLE_Z;          // body centre to trolley origin
const UP = new THREE.Vector3(0, 1, 0);

const shop = {
  trolley: { pos: new THREE.Vector3(), yaw: 0, attached: true, blend: 1, from: new THREE.Vector3(), fromYaw: 0 },
  /** world velocity of the trolley last frame, for the coins' jostle */
  vel: new THREE.Vector3(),
  hand: null as THREE.Object3D | null,
  busy: false,
  walk: null as null | ((x: number, z: number) => boolean),
  /** the trolley is out (shopping) or put away (just walking) */
  out: true,
  /** 0..1, how much of the trolley is showing (it scales in and out) */
  show: 1,
  /** coins arriving: address -> where they come from (world) */
  arriving: new Map<string, THREE.Vector3>(),
};
if (typeof window !== "undefined" && (import.meta.env.DEV || location.search.includes("film="))) (window as unknown as { __shop: typeof shop }).__shop = shop;

const fwdOf = (yaw: number, out = new THREE.Vector3()) => out.set(-Math.sin(yaw), 0, -Math.cos(yaw));

/** Put the trolley in the shopper's hands; if they stand right at an exhibit, step back until it has room. */
function placeTrolley() {
  const walk = shop.walk;
  if (walk) {
    const clearAt = (x: number, z: number, yaw: number) => { const f = fwdOf(yaw); return walk(x, z) && walk(x + f.x * CART_DIST, z + f.z * CART_DIST) && walk(x + f.x * (CART_DIST + 0.35), z + f.z * (CART_DIST + 0.35)); };
    if (!clearAt(nav.body.x, nav.body.z, nav.pose.yaw)) {
      const f = fwdOf(nav.pose.yaw);
      for (let d = 0.2; d < 3; d += 0.2) { const x = nav.body.x - f.x * d, z = nav.body.z - f.z * d; if (clearAt(x, z, nav.pose.yaw)) { nav.body.set(x, nav.body.y, z); break; } }
    }
  }
  const T = shop.trolley;
  T.pos.copy(nav.body).setY(0).addScaledVector(fwdOf(nav.pose.yaw), CART_DIST);
  T.yaw = nav.pose.yaw; T.attached = true; T.blend = 1;
}
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export default function ShopMode({ layout, specs }: { layout: Layout; specs: Spec[] }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    nav.boomTarget = 4.0;
    const cam = new URLSearchParams(location.search).get("cam");   // debug framing: ?cam=yawOffset,boom
    if (cam) { const [cy, bm] = cam.split(",").map(Number); nav.camYaw = cy || 0; if (bm) nav.boomTarget = bm; }
    nav.walkTo = null;
    shop.walk = makeWalkable(layout);
    placeTrolley();
    shop.busy = false;
    setState({ selected: null });
    if (!sessionStorage.getItem("museum.shop.hint")) {
      sessionStorage.setItem("museum.shop.hint", "1");
      toast({ kicker: "Welcome in", title: "Your trolley is ready", text: "W / S walk, A / D turn. Walk up to an exhibit and press E (or tap Grab) to put its token in. The checkout desk is in the rotunda." }, 9000);
    }
    return () => {
      nav.boomTarget = 0; nav.onShopPick = null; nav.frozen = false; nav.faceYaw = null; nav.carry = 0; nav.camYaw = 0; nav.walkTo = null;
      setState({ shopPrompt: null });
    };
  }, []);
  return (
    <>
      <Shopper layout={layout} specs={specs} onReady={() => setReady(true)} />
      <Trolley ready={ready} />
    </>
  );
}

// ------------------------------------------------------------------------------------------------ the figure
/** A person: skin, hair and a navy suit under the museum's light. */
function personOf(src: THREE.MeshStandardMaterial) {
  const m = src.clone();
  m.metalness = 0; m.metalnessMap = null; m.envMapIntensity = 1.25;
  if (/opacity/.test(src.name)) { m.transparent = false; m.alphaTest = 0.35; m.side = THREE.DoubleSide; m.depthWrite = true; }
  if (m.map) m.map.anisotropy = 8;
  // the rooms are lit by baked maps that a moving figure can't receive: a soft key from above, a warm bounce off the marble, a rim
  const body = /body/.test(src.name);
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace("#include <color_fragment>", `#include <color_fragment>
      ${body ? "{ float l = dot(diffuseColor.rgb, vec3(.3,.59,.11)); diffuseColor.rgb = mix(diffuseColor.rgb * vec3(.36, .44, .68) + vec3(.0012,.0016,.0032), diffuseColor.rgb, smoothstep(.03, .2, l)); }" : ""}`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
      {
        vec3 vd = normalize(vViewPosition);
        vec3 upV = normalize((viewMatrix * vec4(0., 1., 0., 0.)).xyz);
        float key = pow(clamp(dot(normal, normalize(upV * .75 + vec3(-.55, 0., .75))) * .6 + .4, 0., 1.), 1.6);
        float bounce = clamp(-dot(normal, upV) * .5 + .5, 0., 1.);
        float rim = pow(1. - clamp(dot(normal, vd), 0., 1.), 3.2) * clamp(dot(normal, upV) * .5 + .7, 0., 1.);
        totalEmissiveRadiance += diffuseColor.rgb * (vec3(1., .93, .84) * key * ${body ? "1.05" : ".72"} + vec3(.34, .25, .16) * bounce) + vec3(1., .8, .55) * rim * ${body ? ".085" : ".05"};
      }`);
  };
  m.customProgramCacheKey = () => "museum-person-" + (body ? "b" : "h");
  return m;
}

type Grab = {
  spec: Spec; stand: THREE.Vector3; phase: "walk" | "turn" | "reach" | "toss" | "return" | "grip"; t: number;
  coin?: THREE.Mesh; from?: THREE.Vector3; to?: THREE.Vector3;
};

function Shopper({ layout, specs, onReady }: { layout: Layout; specs: Spec[]; onReady: () => void }) {
  const char = useGLTF("/shop/gentleman.glb");
  const lib = useGLTF("/shop/moves.glb");
  const walkable = useMemo(() => makeWalkable(layout), [layout]);
  const root = useRef<THREE.Group>(null!);
  const { camera, scene } = useThree();
  const model = useMemo(() => {
    const o = skClone(char.scene) as THREE.Group;
    const mats = new Map<THREE.Material, THREE.Material>();
    o.traverse((c) => {
      const m = c as THREE.SkinnedMesh;
      if (m.isMesh) {
        m.frustumCulled = false;
        const src = m.material as THREE.MeshStandardMaterial;
        if (!mats.has(src)) mats.set(src, personOf(src));
        m.material = mats.get(src)!;
      }
    });
    shop.hand = o.getObjectByName("hand_r") ?? null;
    return o;
  }, [char]);
  const mixer = useMemo(() => new THREE.AnimationMixer(model), [model]);
  const acts = useMemo(() => {
    const a: Record<string, THREE.AnimationAction> = {};
    for (const c of lib.animations) {
      const clip = c.clone();
      clip.tracks = clip.tracks.filter((t) => t.name.endsWith(".quaternion") || t.name === "pelvis.position");
      a[c.name] = mixer.clipAction(clip);
    }
    // pushing a trolley upright: legs and body from the walk (or idle), both arms held forward from the carry walk
    const arm = /^(clavicle|upperarm|lowerarm|hand|(thumb|index|middle|ring|pinky)_0[123])_[lr]\.quaternion$/;
    const clip = (n: string) => lib.animations.find((c) => c.name === n);
    const carry = clip("Walk_Carry_Loop");
    const held = carry ? carry.tracks.filter((t) => arm.test(t.name)).map((t) => new THREE.QuaternionKeyframeTrack(t.name, [0], Array.from(t.values.slice(0, 4)))) : [];
    const keep = (c?: THREE.AnimationClip) => (c ? c.tracks.filter((t) => (t.name.endsWith(".quaternion") || t.name === "pelvis.position") && !arm.test(t.name)) : []);
    const walk = clip("Walk_Loop"), idle = clip("Idle_Loop");
    if (walk && held.length) a.CartWalk = mixer.clipAction(new THREE.AnimationClip("CartWalk", walk.duration, [...keep(walk), ...held]));
    if (idle && held.length) a.CartIdle = mixer.clipAction(new THREE.AnimationClip("CartIdle", idle.duration, [...keep(idle), ...held]));
    for (const k of ["PickUp_Table", "Yes"]) { a[k]?.setLoop(THREE.LoopOnce, 1); if (a[k]) a[k].clampWhenFinished = true; }
    return a;
  }, [lib, mixer]);
  const cur = useRef("");
  const play = (name: string, fade = 0.25) => {
    if (cur.current === name || !acts[name]) return;
    acts[name].reset().setEffectiveWeight(1).fadeIn(fade).play();
    if (cur.current && acts[cur.current]) acts[cur.current].fadeOut(fade);
    cur.current = name;
  };
  useEffect(() => { cur.current = ""; play("CartIdle", 0); onReady(); setState({ shopPrompt: null }); }, [acts]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------------------------------------------------------------- the grab
  const grab = useRef<Grab | null>(null);
  const coinGeo = useMemo(() => new THREE.CylinderGeometry(COIN.r, COIN.r, COIN.t, 40).rotateX(Math.PI / 2), []);
  const gold = useMemo(() => new THREE.MeshStandardMaterial({ color: new THREE.Color(1, 0.74, 0.36), metalness: 1, roughness: 0.22 }), []);
  const startGrab = (spec: Spec) => {
    const s = getState();
    if (shop.busy) return;
    if (s.cart.some((c) => c.address === spec.p.address)) { toast({ kicker: "Already in your trolley", title: "$" + (s.tokens[spec.p.address]?.symbol ?? "") }, 2200); return; }
    if (s.cart.length >= 16) { toast({ kicker: "Trolley full", title: "A composite holds 16 tokens at most" }); return; }
    const f = new THREE.Vector3(spec.slot.face[0], 0, spec.slot.face[2]).normalize();
    const half = spec.slot.kind === "rotunda" ? 2.1 : spec.slot.size / 2;
    let stand = new THREE.Vector3(spec.pos.x, 0, spec.pos.z).addScaledVector(f, half + 0.55);
    const side = new THREE.Vector3(f.z, 0, -f.x);
    for (const o of [0, -0.35, 0.35, -0.7, 0.7, -1.0, 1.0]) { const q = stand.clone().addScaledVector(side, o); if (walkable(q.x, q.z)) { stand = q; break; } }
    shop.busy = true;
    grab.current = { spec, stand, phase: "walk", t: 0 };
    nav.walkTo = new THREE.Vector3(stand.x, nav.body.y, stand.z);
  };
  useEffect(() => {
    nav.onShopPick = (o) => {
      if (o.userData.index || o.userData.desk || !shop.out) return false;
      const spec = specs.find((s) => s.p.address === o.userData.address && s.p.wing === o.userData.wing) ?? specs.find((s) => s.p.address === o.userData.address);
      if (!spec) return false;
      startGrab(spec);
      return true;
    };
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.("input, textarea")) return;
      if (e.code !== "KeyE" || e.repeat || !shop.out) return;
      const p = getState().shopPrompt;
      if (p?.kind === "grab" && p.address) { const spec = specs.find((s) => s.p.address === p.address); if (spec) startGrab(spec); }
      if (p?.kind === "desk") setState({ checkout: true });
    };
    const ev = (e: Event) => { const a = (e as CustomEvent).detail as string; const spec = specs.find((s) => s.p.address === a); if (spec) startGrab(spec); };
    addEventListener("keydown", k);
    addEventListener("museum:grab", ev);
    return () => { removeEventListener("keydown", k); removeEventListener("museum:grab", ev); };
  }, [specs]); // eslint-disable-line react-hooks/exhaustive-deps

  const v = useMemo(() => ({ a: new THREE.Vector3(), b: new THREE.Vector3(), f: new THREE.Vector3(), last: new THREE.Vector3() }), []);
  const promptTick = useRef(0);
  const bursts = useRef<{ m: THREE.Mesh; t: number }[]>([]);
  const burstGeo = useMemo(() => new THREE.RingGeometry(0.9, 1, 64), []);
  const burst = (at: THREE.Vector3) => {
    if (reducedMotion) return;
    const m = new THREE.Mesh(burstGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(0.95, 0.68, 0.3), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    m.position.copy(at);
    scene.add(m);
    bursts.current.push({ m, t: 0 });
  };

  useFrame((_, dtRaw) => {
    const dt = Math.min(dtRaw, 0.05);
    const yaw = nav.pose.yaw;
    root.current.position.set(nav.body.x, 0, nav.body.z);
    root.current.rotation.y = yaw + Math.PI;
    const T = shop.trolley;
    // "Shop" takes a trolley; "Exit shop" puts it away. The shopper stays either way.
    const out = getState().shop;
    if (out !== shop.out) {
      shop.out = out;
      if (out) { placeTrolley(); shop.show = 0; }
      else {
        if (grab.current?.coin) grab.current.coin.removeFromParent();
        grab.current = null; shop.busy = false; nav.frozen = false; nav.faceYaw = null; nav.walkTo = null;
        T.attached = false;
      }
    }
    shop.show += ((out ? 1 : 0) - shop.show) * Math.min(1, dt * 9);
    const g = grab.current;

    // ---------------- locomotion: push while holding the trolley, walk freely without it
    if (!g || g.phase === "walk" || g.phase === "return") {
      if (nav.speed > 0.12) {
        play(T.attached && out ? "CartWalk" : nav.speed > 3.7 ? "Jog_Fwd_Loop" : "Walk_Loop");
        const base = cur.current === "Jog_Fwd_Loop" ? 3.4 : 1.5;
        acts[cur.current]?.setEffectiveTimeScale(reducedMotion ? 0.7 : THREE.MathUtils.clamp(nav.speed / base, 0.55, 2.2));
      } else play(T.attached && out ? "CartIdle" : "Idle_Loop");
    }
    mixer.update(dt);

    // ---------------- the trolley: held rigidly in the hands; where you let go of it, it stays
    v.last.copy(T.pos);
    if (T.attached) {
      fwdOf(yaw, v.f);
      v.a.copy(nav.body).setY(0).addScaledVector(v.f, CART_DIST);
      if (T.blend < 1) {
        // taking hold again: a short ease from where it stood into the hands
        T.blend = Math.min(1, T.blend + dt / 0.3);
        const e = 1 - (1 - T.blend) ** 3;
        T.pos.lerpVectors(T.from, v.a, e);
        T.yaw = T.fromYaw + wrap(yaw - T.fromYaw) * e;
      } else { T.pos.copy(v.a); T.yaw = yaw; }
    }
    shop.vel.subVectors(T.pos, v.last).divideScalar(Math.max(dt, 1e-3));
    nav.carry = out && T.attached && !g ? CART_DIST + 0.35 : 0;

    // ---------------- the grab, step by step
    if (g) {
      g.t += dt;
      const f = new THREE.Vector3(g.spec.slot.face[0], 0, g.spec.slot.face[2]).normalize();
      if (g.phase === "walk") {
        const d = Math.hypot(nav.body.x - g.stand.x, nav.body.z - g.stand.z);
        // let go of the trolley a couple of steps out, so it never runs into the plinth
        if (d < 2.4 && T.attached) T.attached = false;
        if (d < 0.14 || (!nav.walkTo && d < 0.9) || g.t > 12) {
          nav.walkTo = null;
          nav.faceYaw = Math.atan2(f.x, f.z);
          nav.frozen = true;
          if (T.attached) T.attached = false;
          g.phase = "turn"; g.t = 0;
        }
      } else if (g.phase === "turn" && (nav.faceYaw === null || g.t > 0.6)) {
        nav.faceYaw = null;
        play("PickUp_Table", 0.18);
        acts.PickUp_Table?.setEffectiveTimeScale(reducedMotion ? 3 : 1.35);
        g.phase = "reach"; g.t = 0;
      } else if (g.phase === "reach") {
        const at = (acts.PickUp_Table?.getClip().duration ?? 1.6) / 1.35;
        // the token lifts off the medallion, shrinking to coin size, into the reaching hand
        if (!g.coin && g.t > at * 0.12) {
          const tok = getState().tokens[g.spec.p.address];
          const tex = tok ? logoTexture(tok, () => {}) : null;
          const map = logoCache.get(g.spec.p.address) ?? tex;
          const faceM = new THREE.MeshStandardMaterial({ map, roughness: 0.4, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0.12 });
          const coin = new THREE.Mesh(coinGeo, [gold, faceM, faceM]);
          coin.position.copy(g.spec.center);
          coin.scale.setScalar(g.spec.R / COIN.r);
          scene.add(coin);
          g.coin = coin;
          g.from = g.spec.center.clone();
        }
        if (g.coin && shop.hand && g.from) {
          shop.hand.getWorldPosition(v.b);
          const k = THREE.MathUtils.clamp((g.t - at * 0.12) / (at * 0.33), 0, 1);
          const e = k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2;
          g.coin.position.lerpVectors(g.from, v.b, e);
          g.coin.position.y += Math.sin(k * Math.PI) * 0.25;
          g.coin.scale.setScalar(THREE.MathUtils.lerp(g.spec.R / COIN.r, 1, e));
          g.coin.rotation.set(0.25 * e, g.spec.yaw + e * Math.PI * 2, 0);
        }
        if (g.t > at * 0.9) {
          g.phase = "toss"; g.t = 0;
          g.from = g.coin ? g.coin.position.clone() : v.b.clone();
          g.to = T.pos.clone().setY(BASKET.floor + 0.12).addScaledVector(fwdOf(T.yaw), BASKET.cz);
          play("Idle_Loop", 0.3);
          // turn toward the trolley as you toss
          nav.faceYaw = Math.atan2(-(T.pos.x - nav.body.x), -(T.pos.z - nav.body.z));
        }
      } else if (g.phase === "toss" && g.from && g.to) {
        const k = Math.min(1, g.t / (reducedMotion ? 0.05 : 0.55));
        if (g.coin) {
          g.coin.position.lerpVectors(g.from, g.to, k);
          g.coin.position.y += Math.sin(k * Math.PI) * 0.6;
          g.coin.rotation.x += dt * 16; g.coin.rotation.y += dt * 3;
        }
        if (k >= 1) {
          if (g.coin) { g.coin.removeFromParent(); (g.coin.material as THREE.Material[])[1].dispose(); }
          shop.arriving.set(g.spec.p.address, g.to.clone().setY(BASKET.floor + 0.35));
          burst(g.to.clone().setY(BASKET.floor + 0.1));
          if (addToCart(g.spec.p.address, g.spec.p.wing, true)) {
            const sp = g.to.clone().project(camera);
            dispatchEvent(new CustomEvent("museum:added", { detail: { address: g.spec.p.address, x: (sp.x + 1) / 2 * innerWidth, y: (1 - sp.y) / 2 * innerHeight } }));
          }
          // walk back round to the handle and take hold of the trolley again
          fwdOf(T.yaw, v.f);
          const back = T.pos.clone().addScaledVector(v.f, -CART_DIST);
          nav.frozen = false; nav.faceYaw = null;
          if (walkable(back.x, back.z) && back.distanceTo(nav.body.clone().setY(0)) > 0.15) nav.walkTo = new THREE.Vector3(back.x, nav.body.y, back.z);
          g.phase = "return"; g.t = 0;
        }
      } else if (g.phase === "return") {
        fwdOf(T.yaw, v.f);
        const back = v.a.copy(T.pos).addScaledVector(v.f, -CART_DIST);
        const d = Math.hypot(nav.body.x - back.x, nav.body.z - back.z);
        if (d < 0.2 || !nav.walkTo || g.t > 5) {
          nav.walkTo = null;
          nav.faceYaw = T.yaw;
          g.phase = "grip"; g.t = 0;
        }
      } else if (g.phase === "grip" && (nav.faceYaw === null || g.t > 0.5)) {
        nav.faceYaw = null;
        T.from.copy(T.pos); T.fromYaw = T.yaw; T.blend = 0; T.attached = true;
        shop.busy = false;
        grab.current = null;
      }
    } else if (!T.attached && out) {
      // the shopper walked off on their own: take the trolley along again
      T.from.copy(T.pos); T.fromYaw = T.yaw; T.blend = 0; T.attached = true;
    }

    // ---------------- landing bursts
    for (const b of bursts.current) {
      b.t += dt;
      const k = b.t / 0.7;
      b.m.scale.setScalar(0.06 + (1 - (1 - Math.min(1, k)) ** 3) * 0.34);
      (b.m.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - k) * 0.7;
      b.m.quaternion.copy(camera.quaternion);
      if (k >= 1) { b.m.removeFromParent(); (b.m.material as THREE.Material).dispose(); }
    }
    if (bursts.current.length) bursts.current = bursts.current.filter((b) => b.t < 0.7);

    // ---------------- what E would do here (a few times a second)
    if (++promptTick.current % 10 === 0) {
      const s = getState();
      let prompt: typeof s.shopPrompt = null;
      if (!out) prompt = null;
      else if (grab.current) prompt = { kind: "busy", label: grab.current.phase === "return" || grab.current.phase === "grip" ? "Back to the trolley…" : "Grabbing…" };
      else {
        fwdOf(yaw, v.f);
        let best: Spec | null = null, bd = 3.6;
        for (const sp of specs) {
          const dx = sp.pos.x - nav.body.x, dz = sp.pos.z - nav.body.z;
          const dist = Math.hypot(dx, dz);
          const d = dist - (sp.slot.kind === "rotunda" ? 1.6 : 0);
          if (d < bd && (dx * v.f.x + dz * v.f.z) / Math.max(0.01, dist) > 0.2) { bd = d; best = sp; }
        }
        const dd = Math.hypot(DESK.pos[0] - nav.body.x, DESK.pos[2] - nav.body.z);
        if (dd < 3.2 && s.cart.length) prompt = { kind: "desk", label: `Check out · ${s.cart.length} in your trolley` };
        else if (best) {
          const sym = s.tokens[best.p.address]?.symbol ?? "";
          const has = s.cart.some((c) => c.address === best!.p.address);
          prompt = { kind: "grab", address: best.p.address, label: has ? `$${sym} is in your trolley` : `Grab $${sym}` };
        }
      }
      const p0 = s.shopPrompt;
      if (prompt?.label !== p0?.label || prompt?.kind !== p0?.kind) setState({ shopPrompt: prompt });
    }
  });
  return <group ref={root}><primitive object={model} /></group>;
}

// ------------------------------------------------------------------------------------------------ the trolley
/** One merged geometry per material: brass frame, walnut, felt, rubber, leather. */
function trolleyGeometry() {
  const B = BASKET, H = B.floor;
  const parts: Record<string, THREE.BufferGeometry[]> = { brass: [], wood: [], felt: [], rubber: [], leather: [] };
  const box = (k: string, w: number, h: number, d: number, x: number, y: number, z: number) => parts[k].push(new THREE.BoxGeometry(w, h, d).translate(x, y, z));
  const tube = (k: string, a: number[], b: number[], r: number, seg = 10) => {
    const A = new THREE.Vector3(...a), Bv = new THREE.Vector3(...b);
    const dir = Bv.clone().sub(A);
    const g = new THREE.CylinderGeometry(r, r, dir.length(), seg);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir.clone().normalize()));
    g.translate((A.x + Bv.x) / 2, (A.y + Bv.y) / 2, (A.z + Bv.z) / 2);
    parts[k].push(g);
  };
  const z0 = B.cz;
  // basket
  box("felt", B.w - 0.01, 0.012, B.d - 0.01, 0, H - 0.014, z0);
  box("wood", B.w + 0.02, 0.022, B.d + 0.02, 0, H - 0.03, z0);
  box("wood", B.w, 0.07, 0.016, 0, H + 0.035, z0 + B.d / 2);
  box("wood", B.w, 0.07, 0.016, 0, H + 0.035, z0 - B.d / 2);
  box("wood", 0.016, 0.07, B.d, B.w / 2, H + 0.035, z0);
  box("wood", 0.016, 0.07, B.d, -B.w / 2, H + 0.035, z0);
  const barH = B.h - 0.07, barY = H + 0.07 + barH / 2;
  for (let i = 0; i < 11; i++) { const x = -B.w / 2 + (i + 0.5) * (B.w / 11); for (const z of [B.d / 2, -B.d / 2]) tube("brass", [x, barY - barH / 2, z0 + z], [x, barY + barH / 2, z0 + z], 0.0045, 6); }
  for (let i = 0; i < 9; i++) { const z = -B.d / 2 + (i + 0.5) * (B.d / 9); for (const x of [B.w / 2, -B.w / 2]) tube("brass", [x, barY - barH / 2, z0 + z], [x, barY + barH / 2, z0 + z], 0.0045, 6); }
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) tube("brass", [sx * B.w / 2, H - 0.04, z0 + sz * B.d / 2], [sx * B.w / 2, H + B.h + 0.012, z0 + sz * B.d / 2], 0.012);
  tube("brass", [-B.w / 2, H + B.h, z0 + B.d / 2], [B.w / 2, H + B.h, z0 + B.d / 2], 0.01);
  tube("brass", [-B.w / 2, H + B.h, z0 - B.d / 2], [B.w / 2, H + B.h, z0 - B.d / 2], 0.01);
  tube("brass", [B.w / 2, H + B.h, z0 - B.d / 2], [B.w / 2, H + B.h, z0 + B.d / 2], 0.01);
  tube("brass", [-B.w / 2, H + B.h, z0 - B.d / 2], [-B.w / 2, H + B.h, z0 + B.d / 2], 0.01);
  box("brass", 0.2, 0.045, 0.004, 0, H + 0.035, z0 + B.d / 2 + 0.01);
  // chassis and handle
  for (const s of [-1, 1]) {
    tube("brass", [s * 0.26, 0.11, 0.36], [s * 0.26, 0.11, -0.22], 0.013);
    tube("brass", [s * 0.26, 0.11, 0.36], [s * 0.26, H - 0.03, 0.34], 0.011);
    tube("brass", [s * 0.26, 0.11, -0.22], [s * 0.26, HANDLE_Y, HANDLE_Z], 0.013);
  }
  tube("brass", [-0.27, HANDLE_Y, HANDLE_Z], [0.27, HANDLE_Y, HANDLE_Z], 0.016, 14);
  tube("leather", [-0.19, HANDLE_Y, HANDLE_Z], [0.19, HANDLE_Y, HANDLE_Z], 0.022, 16);
  tube("brass", [-0.26, 0.11, 0.06], [0.26, 0.11, 0.06], 0.01);
  const out: Record<string, THREE.BufferGeometry> = {};
  for (const [k, list] of Object.entries(parts)) {
    if (!list.length) continue;
    const flat = list.map((g) => (g.index ? g.toNonIndexed() : g));
    for (const g of flat) { if (g.getAttribute("uv")) g.deleteAttribute("uv"); }
    out[k] = mergeGeometries(flat, false)!;
  }
  return out;
}

const WHEELS: [number, number][] = [[-0.26, 0.32], [0.26, 0.32], [-0.26, -0.2], [0.26, -0.2]];

function Trolley({ ready }: { ready: boolean }) {
  const g = useRef<THREE.Group>(null!);
  const geo = useMemo(trolleyGeometry, []);
  const mats = useMemo(() => ({
    brass: new THREE.MeshStandardMaterial({ color: new THREE.Color(0.86, 0.66, 0.36), metalness: 1, roughness: 0.26, envMapIntensity: 1.3 }),
    wood: new THREE.MeshStandardMaterial({ color: new THREE.Color(0.16, 0.075, 0.035), roughness: 0.3 }),
    felt: new THREE.MeshStandardMaterial({ color: new THREE.Color(0.07, 0.014, 0.018), roughness: 0.95 }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x0b0b0b, roughness: 0.7 }),
    leather: new THREE.MeshStandardMaterial({ color: new THREE.Color(0.05, 0.03, 0.02), roughness: 0.55 }),
  }), []);
  const wheelGeo = useMemo(() => {
    const tyre = new THREE.TorusGeometry(0.055, 0.016, 10, 24).rotateY(Math.PI / 2);
    const hub = new THREE.CylinderGeometry(0.042, 0.042, 0.022, 18).rotateZ(Math.PI / 2);
    return { tyre, hub };
  }, []);
  const wheels = useRef<(THREE.Group | null)[]>([]);
  const last = useRef(new THREE.Vector3());
  useFrame(() => {
    const T = shop.trolley;
    g.current.position.copy(T.pos);
    g.current.rotation.y = T.yaw + Math.PI;   // local +z points away from the shopper
    // it rolls in when you take it and folds away when you exit the shop
    g.current.visible = shop.show > 0.02;
    const e = 1 - (1 - shop.show) ** 3;
    g.current.scale.set(e, e, e);
    const moved = T.pos.distanceTo(last.current);
    last.current.copy(T.pos);
    if (moved < 0.5) for (const w of wheels.current) if (w) w.rotation.x += moved / 0.07;
  });
  return (
    <group ref={g}>
      {Object.entries(geo).map(([k, gg]) => <mesh key={k} geometry={gg} material={mats[k as keyof typeof mats]} />)}
      {WHEELS.map(([x, z], i) => (
        <group key={i} position={[x, 0.07, z]} ref={(r) => { wheels.current[i] = r; }}>
          <mesh geometry={wheelGeo.tyre} material={mats.rubber} />
          <mesh geometry={wheelGeo.hub} material={mats.brass} />
        </group>
      ))}
      {ready && <Coins />}
    </group>
  );
}

// ------------------------------------------------------------------------------------------------ coins in the trolley
// A fixed pile in the trolley's own frame: three across, two deep, in layers, each coin a little tilted and turned.
// New coins drop in with a bounce; every coin sways with the trolley's acceleration on a damped spring.
function slotOf(i: number) {
  const layer = Math.floor(i / 6), j = i % 6;
  const col = j % 3, row = Math.floor(j / 3);
  const rnd = (n: number) => { const x = Math.sin(i * 12.9898 + n * 78.233) * 43758.5453; return x - Math.floor(x); };
  const stagger = layer % 2 ? 0.09 : 0;
  return {
    x: (col - 1) * 0.19 + stagger + (rnd(1) - 0.5) * 0.03,
    z: BASKET.cz + (row - 0.5) * 0.2 + (rnd(2) - 0.5) * 0.03,
    y: BASKET.floor + COIN.t / 2 + 0.002 + layer * (COIN.t + 0.006),
    tiltX: (rnd(3) - 0.5) * 0.16 + (layer ? 0.08 : 0),
    tiltZ: (rnd(4) - 0.5) * 0.16,
    spin: rnd(5) * Math.PI * 2,
  };
}

function Coins() {
  const cart = useStore((s) => s.cart);
  // jostle: a shared spring driven by the trolley's acceleration, read in its own frame
  const sway = useRef({ x: 0, z: 0, vx: 0, vz: 0, lastV: new THREE.Vector3() });
  useFrame((_, dtRaw) => {
    const dt = Math.min(dtRaw, 0.05);
    const s = sway.current;
    const acc = shop.vel.clone().sub(s.lastV).divideScalar(Math.max(dt, 1e-3));
    s.lastV.copy(shop.vel);
    if (acc.length() > 40) acc.setLength(40);   // a teleport (a map jump) shouldn't fling the pile
    const local = acc.applyAxisAngle(UP, -(shop.trolley.yaw + Math.PI));
    const k = 120, c = 9;
    s.vx += (-k * s.x - c * s.vx - local.x * 0.9) * dt;
    s.vz += (-k * s.z - c * s.vz - local.z * 0.9) * dt;
    s.x = THREE.MathUtils.clamp(s.x + s.vx * dt, -0.03, 0.03);
    s.z = THREE.MathUtils.clamp(s.z + s.vz * dt, -0.03, 0.03);
  });
  return <>{cart.slice(0, 16).map((c, i) => <Coin key={c.address} address={c.address} i={i} sway={sway} />)}</>;
}

function Coin({ address, i, sway }: { address: string; i: number; sway: { current: { x: number; z: number } } }) {
  const token = useStore((s) => s.tokens[address]);
  const [, bump] = useState(0);
  const tex = useMemo(() => (token ? logoTexture(token, () => bump((x) => x + 1)) : null), [token?.address]); // eslint-disable-line react-hooks/exhaustive-deps
  const face = logoCache.get(address) ?? tex;
  const mats = useMemo(() => {
    const gold = new THREE.MeshStandardMaterial({ color: new THREE.Color(1, 0.74, 0.36), metalness: 1, roughness: 0.22 });
    const f = new THREE.MeshStandardMaterial({ map: face, emissive: 0xffffff, emissiveMap: face, emissiveIntensity: 0.1, roughness: 0.4 });
    return [gold, f, f];
  }, [face]);
  const geo = useMemo(() => new THREE.CylinderGeometry(COIN.r, COIN.r, COIN.t, quality.mobile ? 24 : 40), []);
  const m = useRef<THREE.Mesh>(null!);
  const slot = useMemo(() => slotOf(i), [i]);
  // where it drops in from, in the trolley's frame
  const drop = useRef<{ y: number; vy: number; x: number; z: number; t: number } | null>(null);
  useEffect(() => {
    const from = shop.arriving.get(address);
    shop.arriving.delete(address);
    const T = shop.trolley;
    const local = from ? from.clone().sub(T.pos).applyAxisAngle(UP, -(T.yaw + Math.PI)) : new THREE.Vector3(slot.x, BASKET.floor + 0.55, slot.z);
    drop.current = reducedMotion ? null : { y: local.y, vy: 0, x: local.x, z: local.z, t: 0 };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useFrame((_, dtRaw) => {
    const dt = Math.min(dtRaw, 0.05);
    const d = drop.current;
    let x = slot.x, y = slot.y, z = slot.z, wob = 0;
    if (d) {
      d.t += dt;
      d.vy -= 9.81 * dt;
      d.y += d.vy * dt;
      if (d.y <= slot.y) { d.y = slot.y; d.vy = -d.vy * 0.35; if (Math.abs(d.vy) < 0.25) { drop.current = null; } }
      const k = Math.min(1, d.t / 0.35);
      x = THREE.MathUtils.lerp(d.x, slot.x, k); z = THREE.MathUtils.lerp(d.z, slot.z, k); y = d.y;
      wob = Math.max(0, 1 - d.t / 0.6) * Math.sin(d.t * 30) * 0.4;
    }
    const s = sway.current;
    const lift = 1 + Math.floor(i / 6) * 0.6;   // upper layers move a little more
    m.current.position.set(x + s.x * lift, y, z + s.z * lift);
    m.current.rotation.set(slot.tiltX + s.z * 4 + wob, slot.spin, slot.tiltZ - s.x * 4);
  });
  return <mesh ref={m} geometry={geo} material={mats} />;
}
