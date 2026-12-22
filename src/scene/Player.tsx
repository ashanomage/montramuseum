// Walking: drag to look, WASD / arrows to walk, click the floor to walk there, click an exhibit to study it.
// Phones: drag to look, tap to walk or open, thumb pad to walk. Collision is the walkable plan exported from Blender.
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { getState, setState } from "../store";
import { reducedMotion } from "./quality";

export type Layout = {
  walk: ({ type: "rect"; x0: number; z0: number; x1: number; z1: number } | { type: "circle"; x: number; z: number; r: number })[];
  obstacles: { x0: number; z0: number; x1: number; z1: number }[];
  exhibits: { room: string; wing: string; kind: string; slot: number; pos: number[]; face: number[]; size: number; view: number[] }[];
  panels: { i: number; pos: number[]; face: number[]; w: number; h: number }[];
  rooms: Record<string, { name: string; bounds: number[] }>;
  spawn: { pos: number[]; yaw: number };
};

export const EYE = 1.62;
export const input = { joy: { x: 0, y: 0 } };   // written by the on-screen thumb pad

export function makeWalkable(L: Layout) {
  return (x: number, z: number) => {
    let inside = false;
    for (const w of L.walk) {
      if (w.type === "rect" ? x >= w.x0 && x <= w.x1 && z >= w.z0 && z <= w.z1 : (x - w.x) ** 2 + (z - w.z) ** 2 <= w.r * w.r) {
        inside = true;
        break;
      }
    }
    if (!inside) return false;
    for (const o of L.obstacles) if (x >= o.x0 && x <= o.x1 && z >= o.z0 && z <= o.z1) return false;
    return true;
  };
}

export function roomAt(L: Layout, x: number, z: number) {
  if (x * x + z * z < 12.2 * 12.2) return "rotunda";
  for (const [k, r] of Object.entries(L.rooms)) {
    const [x0, y0, x1, y1] = r.bounds;
    if (x >= x0 - 0.5 && x <= x1 + 0.5 && -z >= y0 - 0.5 && -z <= y1 + 0.5) return k;
  }
  return getState().room;
}

export type Fly = { to: THREE.Vector3; look: THREE.Vector3; t: number; from: THREE.Vector3; q0: THREE.Quaternion; q1: THREE.Quaternion; dur: number };
export const nav: {
  fly: Fly | null; pickTargets: THREE.Object3D[]; wallTargets: THREE.Object3D[]; architecture: THREE.Object3D | null; walkTo: THREE.Vector3 | null;
  pose: { x: number; z: number; yaw: number };
  /** where the visitor's body is (the camera itself in first person; the shopper in shopping mode) */
  body: THREE.Vector3;
  /** shopping mode: the camera trails the body on a boom of this length (0 = first person) */
  boom: number;
  boomTarget: number;
  /** speed of the body this frame (m/s), for the shopper's walk cycle */
  speed: number;
  /** shopping mode takes over clicks on exhibits */
  onShopPick: ((o: THREE.Object3D) => boolean) | null;
  /** set while the shopper is busy (grabbing): no walking */
  frozen: boolean;
  /** turn the body toward this yaw (grab), then clear */
  faceYaw: number | null;
  /** shopping mode: the camera swings around the shopper by this much (a grab turns it to show the trolley) */
  camYaw: number;
  /** shopping mode: a trolley this far ahead of the body must stay on walkable floor too (0 = none) */
  carry: number;
} = {
  fly: null, pickTargets: [], wallTargets: [], architecture: null, walkTo: null, pose: { x: 0, z: 0, yaw: 0 },
  body: new THREE.Vector3(0, EYE, 30), boom: 0, boomTarget: 0, speed: 0, onShopPick: null, frozen: false, faceYaw: null, camYaw: 0, carry: 0,
};
if (typeof window !== "undefined" && (import.meta.env.DEV || location.search.includes("film="))) (window as unknown as { __nav: typeof nav }).__nav = nav;

/** Glide the camera to a viewpoint and face a target. */
export function flyTo(camera: THREE.Camera, to: THREE.Vector3, look: THREE.Vector3, dur = 1.4) {
  const m = new THREE.Matrix4().lookAt(to, look, new THREE.Vector3(0, 1, 0));
  const q1 = new THREE.Quaternion().setFromRotationMatrix(m);
  nav.walkTo = null;
  nav.fly = { from: camera.position.clone(), to: to.clone(), look: look.clone(), t: 0, q0: camera.quaternion.clone(), q1, dur: reducedMotion ? 0.01 : dur };
}

export function Player({ layout, onPick }: { layout: Layout; onPick: (o: THREE.Object3D) => void }) {
  const { camera, gl } = useThree();
  const walkable = useMemo(() => makeWalkable(layout), [layout]);
  const keys = useRef<Record<string, boolean>>({});
  const look = useRef({ yaw: 0, pitch: -0.02 });
  const vel = useRef(new THREE.Vector3());
  const bob = useRef(0);
  const camYawS = useRef(0);
  const boomL = useRef(0);
  const ray = useMemo(() => new THREE.Raycaster(), []);

  useEffect(() => {
    const [x, y, z] = layout.spawn.pos;
    camera.position.set(x, EYE, z);
    look.current.yaw = 0;
    const at = new URLSearchParams(location.search).get("at");
    if (at) {
      const [ax, az, ayaw, ap] = at.split(",").map(Number);
      camera.position.set(ax, EYE, az);
      look.current.yaw = ((ayaw || 0) * Math.PI) / 180;
      look.current.pitch = ((ap || 0) * Math.PI) / 180;
    }
    camera.rotation.order = "YXZ";
    nav.body.copy(camera.position);
  }, [layout, camera]);

  useEffect(() => {
    const el = gl.domElement;
    let down: { x: number; y: number; id: number; moved: number } | null = null;
    const pointers = new Map<number, { x: number; y: number }>();
    const kd = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.("input, textarea")) return;
      keys.current[e.code] = true;
      if (["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)) {
        nav.fly = null;
        nav.walkTo = null;
      }
    };
    const ku = (e: KeyboardEvent) => (keys.current[e.code] = false);
    const pd = (e: PointerEvent) => {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      down = { x: e.clientX, y: e.clientY, id: e.pointerId, moved: 0 };
      el.setPointerCapture(e.pointerId);
    };
    const pm = (e: PointerEvent) => {
      if (!down || e.pointerId !== down.id) return;
      const p = pointers.get(e.pointerId)!;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      down.moved += Math.abs(dx) + Math.abs(dy);
      if (down.moved > 6) {
        const s = e.pointerType === "touch" ? 0.0052 : 0.0032;
        look.current.yaw += dx * s;
        look.current.pitch = THREE.MathUtils.clamp(look.current.pitch - dy * s, -1.2, 1.2);
        if (nav.fly) syncLookFromCamera();
        nav.fly = null;
      }
    };
    const pu = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      if (!down || e.pointerId !== down.id) return;
      const click = down.moved <= 6;
      down = null;
      if (!click) return;
      const r = el.getBoundingClientRect();
      const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      const hitEx = ray.intersectObjects([...nav.pickTargets, ...nav.wallTargets], false)[0];
      const hitArch = nav.architecture ? ray.intersectObject(nav.architecture, true)[0] : undefined;
      if (hitEx && (!hitArch || hitEx.distance <= hitArch.distance + 0.05) && hitEx.distance < 30 + nav.boom) {
        if (nav.onShopPick?.(hitEx.object)) return;
        onPick(hitEx.object);
        return;
      }
      if (hitArch && hitArch.face && hitArch.point.y < 0.05) {
        const p = hitArch.point;
        const t = new THREE.Vector3(p.x, EYE, p.z);
        // stop short of where you clicked, never inside an obstacle
        const d = t.clone().sub(nav.body).setY(0);
        if (d.length() > 0.6) {
          d.setLength(Math.max(0, d.length() - (nav.boom > 0.5 ? 0.1 : 0.5)));
          const goal = nav.body.clone().add(d);
          goal.y = EYE;
          if (walkable(goal.x, goal.z)) {
            nav.walkTo = goal;
            nav.fly = null;
          }
        }
      }
    };
    const wheel = (e: WheelEvent) => {
      // trackpad / wheel walks forward and back, gently
      if ((e.target as HTMLElement) !== el) return;
      const f = new THREE.Vector3(-Math.sin(look.current.yaw), 0, -Math.cos(look.current.yaw));
      const step = THREE.MathUtils.clamp(-e.deltaY * 0.004, -0.8, 0.8);
      if (nav.boom > 0.5) { nav.boomTarget = THREE.MathUtils.clamp(nav.boomTarget + e.deltaY * 0.003, 2.2, 6.5); return; }
      const n = nav.body.clone().addScaledVector(f, step);
      if (walkable(n.x, n.z)) nav.body.copy(n);
      nav.fly = null;
    };
    const syncLookFromCamera = () => {
      const e = new THREE.Euler().setFromQuaternion(camera.quaternion, "YXZ");
      look.current.yaw = e.y;
      look.current.pitch = -e.x;
    };
    addEventListener("keydown", kd);
    addEventListener("keyup", ku);
    el.addEventListener("pointerdown", pd);
    el.addEventListener("pointermove", pm);
    el.addEventListener("pointerup", pu);
    el.addEventListener("pointercancel", pu);
    el.addEventListener("wheel", wheel, { passive: true });
    (nav as any).sync = syncLookFromCamera;
    return () => {
      removeEventListener("keydown", kd);
      removeEventListener("keyup", ku);
      el.removeEventListener("pointerdown", pd);
      el.removeEventListener("pointermove", pm);
      el.removeEventListener("pointerup", pu);
      el.removeEventListener("pointercancel", pu);
      el.removeEventListener("wheel", wheel);
    };
  }, [camera, gl, ray, walkable, onPick]);

  useFrame((_, dtRaw) => {
    const dt = Math.min(dtRaw, 0.05);
    const k = keys.current;
    if (!getState().entered) return;
    // a glide in progress (to an exhibit)
    if (nav.fly && nav.boomTarget > 0) nav.fly = null;   // no glides in shopping mode: the shopper walks
    if (nav.fly) {
      const f = nav.fly;
      f.t = Math.min(1, f.t + dt / f.dur);
      const e = f.t < 0.5 ? 4 * f.t ** 3 : 1 - (-2 * f.t + 2) ** 3 / 2;
      camera.position.lerpVectors(f.from, f.to, e);
      camera.quaternion.slerpQuaternions(f.q0, f.q1, e);
      nav.body.copy(camera.position);
      if (f.t >= 1) {
        nav.fly = null;
        (nav as any).sync();
      }
      return;
    }
    const fwd = new THREE.Vector3(-Math.sin(look.current.yaw), 0, -Math.cos(look.current.yaw));
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const want = new THREE.Vector3();
    if (k.KeyW || k.ArrowUp) want.add(fwd);
    if (k.KeyS || k.ArrowDown) want.sub(fwd);
    const third = nav.boomTarget > 0;
    // shopping mode steers like a person with a trolley: A / D and the thumb pad turn you, W / S walk
    if (third) {
      const turn = (k.KeyA || k.ArrowLeft ? 1 : 0) - (k.KeyD || k.ArrowRight ? 1 : 0) - input.joy.x * 1.2;
      look.current.yaw += turn * dt * 2.4;
      if (input.joy.y) want.addScaledVector(fwd, -input.joy.y);
    } else {
      if (k.KeyA) want.sub(right);
      if (k.KeyD) want.add(right);
      if (k.ArrowLeft) look.current.yaw += dt * 1.6;
      if (k.ArrowRight) look.current.yaw -= dt * 1.6;
      if (input.joy.x || input.joy.y) want.addScaledVector(fwd, -input.joy.y).addScaledVector(right, input.joy.x);
    }
    if (nav.frozen) want.set(0, 0, 0);
    if (nav.faceYaw !== null) {
      let dy = nav.faceYaw - look.current.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      look.current.yaw += dy * Math.min(1, dt * 5);
      if (Math.abs(dy) < 0.02) nav.faceYaw = null;
    }
    let speed = third ? (k.ShiftLeft || k.ShiftRight ? 5.8 : 3.53) : k.ShiftLeft || k.ShiftRight ? 4.2 : 2.2;
    if (nav.walkTo && want.lengthSq() === 0 && !nav.frozen) {
      const d = nav.walkTo.clone().sub(nav.body).setY(0);
      if (d.length() < 0.08) nav.walkTo = null;
      else {
        want.copy(d.normalize());
        speed = Math.min(third ? 3.75 : 2.6, d.length() * 2 + 0.6);
        // turn gently toward where you're going
        const targetYaw = Math.atan2(-want.x, -want.z);
        let dy = targetYaw - look.current.yaw;
        dy = Math.atan2(Math.sin(dy), Math.cos(dy));
        look.current.yaw += dy * Math.min(1, dt * (third ? 6 : 2.5));
      }
    } else if (want.lengthSq() > 0) nav.walkTo = null;
    if (want.lengthSq() > 1) want.normalize();
    vel.current.lerp(want.multiplyScalar(speed), 1 - Math.exp(-dt * 9));
    const p = nav.body;
    const nx = p.x + vel.current.x * dt, nz = p.z + vel.current.z * dt;
    // with a trolley ahead, its spot must be clear too (unless it is already stuck, so you can always back out)
    const fx = -Math.sin(look.current.yaw) * nav.carry, fz = -Math.cos(look.current.yaw) * nav.carry;
    const stuck = nav.carry > 0 && !walkable(p.x + fx, p.z + fz);
    const ok = (x: number, z: number) => walkable(x, z) && (!nav.carry || stuck || walkable(x + fx, z + fz));
    if (ok(nx, nz)) { p.x = nx; p.z = nz; }
    else if (ok(nx, p.z)) { p.x = nx; vel.current.z = 0; }
    else if (ok(p.x, nz)) { p.z = nz; vel.current.x = 0; }
    else { vel.current.set(0, 0, 0); nav.walkTo = null; }
    const sp = Math.hypot(vel.current.x, vel.current.z);
    nav.speed = sp;
    bob.current += sp * dt * 3.6;
    // the boom: 0 in first person, ~3.6 m behind and above the shopper in shopping mode (shortened at walls)
    nav.boom += (nav.boomTarget - nav.boom) * (1 - Math.exp(-dt * (reducedMotion ? 60 : 3.2)));
    if (nav.boom < 0.02 && nav.boomTarget === 0) nav.boom = 0;
    if (nav.boom > 0) {
      look.current.pitch = THREE.MathUtils.clamp(look.current.pitch, -0.3, 0.75);
      const pitch = -look.current.pitch * Math.min(1, nav.boom / 2) - 0.3 * Math.min(1, nav.boom / 2);
      // the camera swings round behind you a beat after you turn, like a follow cam
      let dcy = look.current.yaw - camYawS.current; dcy = Math.atan2(Math.sin(dcy), Math.cos(dcy));
      camYawS.current += dcy * (1 - Math.exp(-dt * (reducedMotion ? 30 : 4.5)));
      const cy = camYawS.current + nav.camYaw;
      const dir = new THREE.Vector3(-Math.sin(cy) * Math.cos(pitch), Math.sin(pitch), -Math.cos(cy) * Math.cos(pitch));
      const head = new THREE.Vector3(p.x, 1.55, p.z);
      let L = nav.boom;
      for (let d = 0.4; d <= nav.boom; d += 0.2) { const q = head.clone().addScaledVector(dir, -d); if (!walkable(q.x, q.z)) { L = Math.max(0.6, d - 0.35); break; } }
      // pull in quickly at a wall, ease back out slowly: no snapping
      boomL.current += (L - boomL.current) * (1 - Math.exp(-dt * (L < boomL.current ? 14 : 2.5)));
      camera.position.copy(head).addScaledVector(dir, -boomL.current);
      // over the right shoulder, so the trolley ahead stays in view
      camera.position.add(new THREE.Vector3(Math.cos(cy), 0, -Math.sin(cy)).multiplyScalar(0.4 * Math.min(1, nav.boom / 3)));
      camera.position.y = Math.max(0.5, Math.min(4.2, camera.position.y));
      camera.rotation.set(pitch, cy, 0, "YXZ");
    } else {
      camYawS.current = look.current.yaw;
      boomL.current = 0;
      camera.position.set(p.x, EYE + (reducedMotion ? 0 : Math.sin(bob.current * 2) * 0.012 * Math.min(1, sp / 2)), p.z);
      camera.rotation.set(-look.current.pitch, look.current.yaw, 0, "YXZ");
    }
    nav.pose.x = p.x;
    nav.pose.z = p.z;
    nav.pose.yaw = look.current.yaw;
    const room = roomAt(layout, p.x, p.z);
    if (room !== getState().room) setState({ room });
  });
  return null;
}
