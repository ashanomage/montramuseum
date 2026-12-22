// The Composites film's directed shots: ?film=shop with the director's camera (__film.cam). Usage:
//   node scripts/film-shots.mjs test            three stills per shot, for framing
//   node scripts/film-shots.mjs [shot ...]      1920x1080 30 fps MP4s in ../public/museum-shop/d-<shot>.mp4
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { chromium } from "playwright-core";
const BASE = process.env.MUSEUM_URL ?? "http://localhost:5194", FPS = 30, D = Math.PI / 180;
const OUT = path.resolve(import.meta.dirname, "../../public/museum-shop"), TMP = path.resolve(import.meta.dirname, "../../../.film-frames");
const FILL = ["BLOB", "LEASH", "Troy", "HERMES", "EQTR", "UNSEEN", "LiquidV", "IMG"];
const PANTHEON = "0x892723bf41f2e1af70adb1ff19036810888473a3";
const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k), sm = (k) => k * k * (3 - 2 * k);
// rel shots: [right, up, ahead] metres from the shopper along `yaw`; a -> b over the shot
const rel = (yaw, a, b, la, lb, fov) => (k) => ({ yaw: yaw * D, pos: mix(a, b, sm(k)), look: mix(la, lb, sm(k)), fov });
const world = (a, b, la, lb, fov) => (k) => ({ world: true, pos: mix(a, b, sm(k)), look: mix(la, lb, sm(k)), fov });
const up = (t, a, d) => sm(Math.min(1, Math.max(0, (t - a) / d)));
const behind = (s, size, pos, yaw, o, italic) => ({ s, size, pos: [pos[0], pos[1] - 0.12 * (1 - o), pos[2]], rel: true, yaw: yaw * D, rotY: Math.PI + yaw * D, o, italic });
const fixed = (s, size, pos, rot, o) => ({ s, size, pos: [pos[0], pos[1] - 0.18 * (1 - o), pos[2]], rotY: rot * D, o });
const W = { 0: ["KeyW", 1] };
export const SHOTS = {
  face: { at: "0,17.5,0,0", d: 1.5, cart: FILL, keys: W, cam: rel(0, [-0.35, 1.6, 1.25], [0.35, 1.55, 1.4], [0, 1.5, 0], [0, 1.45, 0], 34) },
  back: { at: "16,0,-90,0", d: 1.5, cart: FILL, keys: W, cam: rel(-90, [1.1, 1.5, -1.0], [1.2, 1.4, 0.9], [0, 1.15, 0.2], [0, 1.1, 0.3], 44) },
  // trading at an exhibit: he stands at Pantheon on the left, the right side of the frame is kept for the panel
  trade: { long: 1, at: "24.5,1.7,180,0", d: 5.4, cart: FILL, cam: world([23.3, 1.75, -1.3], [23.2, 1.65, -0.7], [23.2, 1.45, 4.4], [23.1, 1.45, 4.4], 42) },
  // the tour: what the museum is
  above: { long: 1, at: "0,4.6,0,0", d: 3.6, cart: FILL, cam: world([0.6, 8.6, 9.6], [-0.4, 6.2, 8.6], [0, 1.6, -0.5], [0, 2.2, -0.5], 52), text: (k, t) => [fixed("50 tokens.", 1.5, [0, 4.7, -3.0], 0, up(t, 0.55, 0.3))] },
  nave: { long: 1, at: "0,-36,180,0", d: 3.8, cart: FILL, cam: world([0.4, 3.4, -13.6], [0.1, 1.7, -20.5], [0, 2.6, -40], [0, 2.4, -40], 50), text: (k, t) => [fixed("Marble and gold.", 1.5, [0, 4.6, -30], 0, up(t, 0.35, 0.35))] },
  wall: { long: 1, at: "32,0,0,0", d: 3.2, cart: FILL, cam: world([25.6, 1.7, 1.6], [24.6, 1.75, 2.35], [24.2, 1.95, 5.4], [24.0, 2.0, 5.4], 44) },
  chart: { long: 1, at: "32,0,0,0", d: 3.6, cart: FILL, cam: world([22.7, 2.35, 3.6], [23.3, 2.25, 3.75], [22.9, 2.2, 5.6], [23.4, 2.1, 5.6], 38) },
  glass: { long: 1, at: "0,-20,0,0", d: 3.2, cart: FILL, cam: world([2.2, 1.9, -21.9], [2.5, 1.85, -23.1], [4.5, 1.8, -23.5], [4.5, 1.8, -23.5], 40) },
  wheel: { at: "0,17,0,0", d: 2.8, cart: FILL, keys: W, cam: rel(0, [0.8, 0.12, 2.5], [0.6, 0.55, 3.9], [0.1, 0.85, 0], [0, 1.45, 0], 46), text: (k, t) => [behind("You can't buy a museum.", 0.62, [0, 2.62, -1.6], 0, up(t, 0.05, 0.3))] },
  hero: { at: "0,17.5,0,0", d: 2.8, cart: FILL, keys: W, cam: rel(0, [-1.3, 0.75, 3.5], [0.9, 1.0, 3.2], [0, 1.45, 0], [0, 1.5, 0], 44), text: (k, t) => [behind("On Montra,", 0.95, [0, 3.08, -1.6], 0, up(t, 0, 0.2)), behind("you can.", 0.95, [0, 2.34, -1.6], 0, up(t, 0.85, 0.2), true)] },
  dome: { long: 1, at: "0,14.5,0,0", d: 3.95, cart: FILL, keys: W, cam: rel(0, [0.9, 0.7, -3.4], [0.2, 1.4, -4.4], [0, 1.8, 4], [0, 3.2, 6], 54), text: (k, t) => [fixed("Every wing is a live index.", 1.45, [0, 6.0, -2.5], 0, up(t, 0.25, 0.4))] },
  track: { long: 1, at: "16,0,-90,0", d: 3.4, cart: FILL, keys: W, cam: rel(-90, [3.6, 1.25, 0.4], [3.4, 1.1, 1.2], [0, 1.45, 0.5], [0, 1.45, 0.5], 46), text: (k, t) => [fixed("Take what you believe in.", 1.15, [21.8, 3.15, -4.2], 0, up(t, 0.1, 0.3))] },
  coins: { at: "16.2,0,-90,0", d: 4.4, cart: FILL, keys: W, cam: rel(-90, [0.75, 1.75, 1.75], [0.35, 1.45, 1.6], [0, 0.72, 0.82], [0, 0.72, 0.82], 30) },
  grab: { long: 1, at: "18.5,0.5,-60,0", d: 5.6, cart: FILL.slice(0, 5), on: { 4: `dispatchEvent(new CustomEvent('museum:grab',{detail:'${PANTHEON}'}))` }, plinth: PANTHEON, cam: rel(0, [-2.7, 1.5, 1.5], [-2.3, 1.45, 2.1], [0.6, 1.2, 0.75], [0.7, 1.15, 0.8], 46) },
  board: { at: "26,0,-90,0", d: 5, cart: FILL, keys: W, cam: rel(-90, [0.5, 1.5, -2.6], [1.1, 1.75, -1.6], [0, 1.7, 6], [0.2, 1.9, 6], 44) },
  museum: { at: "2,-4,0,0", d: 4.6, cart: FILL, cam: world([-3.0, 1.5, -5.0], [-4.3, 1.95, -6.3], [-4.6, 2.0, -8.95], [-4.6, 2.0, -8.95], 40) },
  vault: { long: 1, at: "0,-13.6,0,0", d: 5, cart: FILL, keys: W, cam: rel(0, [2.6, 0.6, 1.2], [1.3, 1.9, -4.0], [0, 1.0, 0.6], [0, 1.3, 6], 42) },
  close: { long: 1, at: "2,-50,180,0", d: 7.5, cart: FILL, keys: W, cam: rel(180, [0.7, 1.0, 3.7], [0, 1.7, 6.6], [0, 1.75, 0.2], [0, 2.05, 0], 46), text: (k, t) => [behind("The Montra Museum", 0.78, [0, 3.1, -1.4], 180, up(t, 1.1, 0.5)), behind("Now open for shopping.", 0.58, [0, 2.38, -1.4], 180, up(t, 2.65, 0.4), true)] },
  floor: { long: 1, at: "16.5,0,-90,0", d: 1.8, cart: FILL, keys: W, cam: rel(-90, [0.9, 0.75, -3.0], [0.6, 0.8, -3.3], [0, 1.7, 5], [0, 1.8, 5], 50), text: (k, t) => [fixed("The Trading Floor", 1.7, [30, 3.3, 2.6], -90, up(t, 0, 0.18))] },
  memes: { long: 1, at: "13,-35.5,-90,0", d: 1.8, cart: FILL, keys: W, cam: rel(-90, [0.9, 0.75, -3.0], [0.6, 0.8, -3.3], [0, 1.7, 5], [0, 1.8, 5], 50), text: (k, t) => [fixed("The Memes", 1.7, [26, 3.3, -33.6], -90, up(t, 0, 0.18))] },
  hall: { long: 1, at: "0,-14.5,0,0", d: 1.8, cart: FILL, keys: W, cam: rel(0, [0.9, 0.75, -3.0], [0.6, 0.8, -3.3], [0, 1.7, 5], [0, 1.8, 5], 50), text: (k, t) => [fixed("The Vault", 1.7, [1.9, 3.3, -28], 0, up(t, 0, 0.18))] },
  swap: { long: 1, at: "-33,-34.5,0,0", d: 4.8, cart: FILL, swap: { frame: 39, out: "0xb97b1a77c2039addc78b594300c4f69ebbcba3e2", in: "0xe761f85b95189dc0662db9f2a7f26bfccda3cef7" }, cam: world([-34.6, 1.55, -36.7], [-35.0, 1.7, -37.4], [-35.5, 1.75, -39.9], [-35.5, 1.8, -39.9], 40) },
};
const args = process.argv.slice(2), test = args[0] === "test", want = test ? args.slice(1) : args;
const list = Object.entries(SHOTS).filter(([k]) => !want.length || want.includes(k));
const chrome = process.env.LOCALAPPDATA + "\\Google\\Chrome\\Application\\chrome.exe";
const browser = await chromium.launch({ executablePath: chrome, headless: false, args: ["--use-angle=d3d11", "--force_high_performance_gpu", "--window-size=1940,1180", "--disable-background-timer-throttling", "--disable-renderer-backgrounding"] });
mkdirSync(TMP, { recursive: true });
const one = async ([name, s]) => {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  page.on("pageerror", (e) => console.log(name, "page:", e.message.slice(0, 160)));
  await page.goto(`${BASE}/?film=shop&enter&q=high&at=${s.at}`, { waitUntil: "load" });
  await page.waitForFunction(() => window.__film && window.__film.ready(), null, { timeout: 180000, polling: 500 });
  await page.evaluate(([fill, cam]) => {
    const st = window.__st, toks = Object.values(st.getState().tokens);
    st.setState({ cart: fill.map((y) => toks.find((t) => t.symbol === y)).filter(Boolean).map((t) => ({ address: t.address, addedAt: Date.now() })) });
    window.__film.cam = cam;
  }, [s.cart, s.cam(0)]);
  const P = s.plinth ? await page.evaluate((a) => { const o = window.__nav.pickTargets.find((x) => x.userData.address === a); o.updateWorldMatrix(true, false); const e = o.matrixWorld.elements; return [e[12], e[14]]; }, s.plinth) : null;
  if (P) console.log(name, 'plinth', P);
  const cam = (k) => { const c = s.cam(k); if (!P) return c; const o = Math.sign(-P[1]) || 1, at = (v) => [P[0] + v[0], v[1], P[1] + o * v[2]]; return { world: true, pos: at(c.pos), look: at(c.look), fov: c.fov }; };
  if (s.swap) await page.evaluate(async (w) => {
    const st = window.__st, now = st.getState(), old = now.placements.find((p) => p.address === w.in); window.__in = old;
    const d = await fetch("https://api.montramarkets.xyz/api/tokens/" + w.out).then((r) => r.json()).catch(() => null);
    window.__swap = (a) => { const g = st.getState(); st.useServedPlacements({ ...g.collection, placements: g.placements.map((p) => p.wing === old.wing && p.slot === old.slot ? { ...p, address: a } : p), moves: [] }, true); };
    console.log(!!d); const g = st.getState(); const img = g.tokens[w.out]?.image ?? d?.image; if (img) { const i = new Image(); i.crossOrigin = 'anonymous'; i.src = img; await i.decode().catch(() => {}); }
    window.__swap(w.out);
  }, s.swap);
  for (let w = 0; w < (s.swap ? 40 : s.long ? 26 : 14); w++) { await page.evaluate(([t]) => window.__film.warm(t, 10), [100 + w]); await page.waitForTimeout(800); }
  const dir = path.join(TMP, name); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  const n = Math.round(s.d * FPS), t0 = Date.now(), keep = new Set([2, n >> 2, n >> 1, (3 * n) >> 2, n - 1]);
  for (let i = 0; i < n; i++) {
    const url = await page.evaluate(([t, cam, key, js, texts]) => {
      window.__film.cam = cam; window.__film.texts = texts;
      if (key) dispatchEvent(new KeyboardEvent(key[1] ? "keydown" : "keyup", { code: key[0] }));
      if (js) (0, eval)(js);
      return window.__film.step(t, 0.95);
    }, [110 + i / FPS, cam(i / (n - 1)), s.keys?.[i] ?? null, s.on?.[i] ?? (s.swap?.frame === i ? `window.__swap("${s.swap.in}")` : ""), s.text ? s.text(i / (n - 1), i / FPS) : []]);
    if (s.swap) await page.waitForTimeout(25);
    if (!test || keep.has(i)) writeFileSync(path.join(dir, `f${String(i).padStart(4, "0")}.jpg`), Buffer.from(url.split(",")[1], "base64"));
  }
  if (!test) execFileSync("ffmpeg", ["-v", "error", "-y", "-framerate", String(FPS), "-i", path.join(dir, "f%04d.jpg"), "-c:v", "libx264", "-crf", "13", "-preset", "medium", "-pix_fmt", "yuv420p", path.join(OUT, `d-${name}.mp4`)]);
  console.log(name, n, ((Date.now() - t0) / 1000).toFixed(1) + "s");
  await page.close();
};
for (const x of list) await one(x);
await browser.close();
