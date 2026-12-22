// Frame-exact shots of the shopper for the Composites film: the page runs in ?film=shop, this script steps its clock
// one frame at a time, drives the keys and the camera, and writes 1920x1080 JPEGs, then an MP4 per shot.
// Usage: node scripts/capture-shop.mjs [shot ...]   (museum dev server on 5194 or MUSEUM_URL)
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { chromium } from "playwright-core";

const OUT = path.resolve(import.meta.dirname, "../../public/museum-shop");
const BASE = process.env.MUSEUM_URL ?? "http://localhost:5194";
const FPS = 30;
const PANTHEON = "0x892723bf41f2e1af70adb1ff19036810888473a3";
// a full trolley for the walking shots (the grab shot starts nearly empty)
const FILL = ["BLOB", "LEASH", "Troy", "HERMES", "EQTR", "UNSEEN", "LiquidV", "IMG"];

// each shot: where to stand (at=x,z,yawDeg,pitchDeg), seconds, ui on/off, the cart, and what happens per frame
const SHOTS = {
  grab: { at: "21.6,1.4,-118,8", d: 5.4, ui: true, cart: FILL.slice(0, 4), cam: (k) => ({ camYaw: -1.05 + 0.25 * k, boom: 3.0 - 0.3 * k }), on: { 6: `dispatchEvent(new CustomEvent('museum:grab',{detail:'${PANTHEON}'}))` } },
  push: { at: "16.2,0,-90,10", d: 5, ui: false, cart: FILL, keys: { 0: ["KeyW", 1] }, cam: (k) => ({ camYaw: 0.42 - 0.3 * k, boom: 3.6 }) },
  turn: { at: "0,8.6,0,6", d: 4.6, ui: false, cart: FILL, keys: { 0: ["KeyA", 1], 70: ["KeyA", 0] }, cam: (k) => ({ camYaw: 0.9 * Math.sin(k * Math.PI), boom: 4.2 - 0.6 * k }) },
  board: { at: "26,0,-90,12", d: 4.6, ui: false, cart: FILL, keys: { 0: ["KeyW", 1] }, cam: (k) => ({ camYaw: -0.15 + 0.2 * k, boom: 3.2 + 1.2 * k }) },
  vault: { at: "0,-13.6,0,8", d: 4.6, ui: false, cart: FILL.slice(0, 6), keys: { 0: ["KeyW", 1] }, cam: (k) => ({ camYaw: 0.6 - 0.5 * k, boom: 3.4 }) },
  hero: { at: "0,9.4,0,-6", d: 4.6, ui: false, cart: FILL, cam: (k) => ({ camYaw: Math.PI - 0.6 + 1.2 * k, boom: 3.2 }) },
};

const want = process.argv.slice(2);
const list = Object.entries(SHOTS).filter(([k]) => !want.length || want.includes(k));
const chrome = process.env.LOCALAPPDATA + "\\Google\\Chrome\\Application\\chrome.exe";
const browser = await chromium.launch({ executablePath: chrome, headless: false, args: ["--use-angle=d3d11", "--force_high_performance_gpu", "--window-size=1940,1180", "--disable-background-timer-throttling", "--disable-renderer-backgrounding"] });

for (const [name, s] of list) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  page.on("pageerror", (e) => console.log("page:", e.message.slice(0, 160)));
  await page.goto(`${BASE}/?film=shop&enter&q=high&at=${s.at}`, { waitUntil: "load" });
  await page.waitForFunction(() => window.__film && window.__film.ready(), null, { timeout: 180000, polling: 500 });
  await page.evaluate(([fill, hideUi]) => {
    const st = window.__st; const toks = Object.values(st.getState().tokens);
    st.setState({ cart: fill.map((sym) => toks.find((t) => t.symbol === sym)).filter(Boolean).map((t) => ({ address: t.address, addedAt: Date.now() })) });
    sessionStorage.setItem("museum.shop.hint", "1");
    if (hideUi) { const el = document.createElement("style"); el.textContent = ".hud-top,.cartbar,.actions,.caption{display:none!important}"; document.head.appendChild(el); }
  }, [s.cart, !s.ui]);
  // warm: walls draw, logos arrive, the trolley settles
  for (let w = 0; w < 5; w++) { await page.evaluate(([t]) => window.__film.warm(t, 10), [100 + w]); await page.waitForTimeout(900); }
  const dir = path.join(OUT, name);
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  const n = Math.round(s.d * FPS);
  const t0 = Date.now();
  for (let i = 0; i < n; i++) {
    const k = i / (n - 1);
    const cam = s.cam ? s.cam(k) : {};
    const key = s.keys?.[i];
    const js = s.on?.[i] ?? "";
    // the DOM's own animations (cart bar) run on the wall clock: give them real time between frames
    const url = await page.evaluate(([t, cam, key, js]) => {
      const n = window.__nav; if (cam.camYaw !== undefined) n.camYaw = cam.camYaw; if (cam.boom !== undefined) n.boomTarget = cam.boom;
      if (key) dispatchEvent(new KeyboardEvent(key[1] ? "keydown" : "keyup", { code: key[0] }));
      if (js) (0, eval)(js);
      return window.__film.step(t);
    }, [110 + i / FPS, cam, key ?? null, js]);
    writeFileSync(path.join(dir, `f${String(i).padStart(4, "0")}.jpg`), Buffer.from(url.split(",")[1], "base64"));
    if (s.ui) await page.waitForTimeout(33);
  }
  execFileSync("ffmpeg", ["-v", "error", "-y", "-framerate", String(FPS), "-i", path.join(dir, "f%04d.jpg"), "-c:v", "libx264", "-crf", "14", "-preset", "slow", "-pix_fmt", "yuv420p", path.join(OUT, name + ".mp4")]);
  rmSync(dir, { recursive: true, force: true });
  console.log(name, n, "frames", ((Date.now() - t0) / 1000).toFixed(1) + "s");
  await page.close();
}
await browser.close();
