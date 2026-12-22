// Records the museum for the launch film: scripted camera moves, frame-exact (the page's clock is set per frame),
// 1920x1080 JPEG frames, then one MP4 per shot.
// Usage: node scripts/capture.mjs [shotName ...]   (dev server on 5190 must be running)
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { chromium } from "playwright-core";

const OUT = path.resolve(import.meta.dirname, "../../public/museum-film");
const FPS = 30;
const ease = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const easeIn = (t) => t * t * t;
const easeOut = (t) => 1 - (1 - t) ** 3;
const lerp = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

// p0 -> p1 camera, l0 -> l1 look target, seconds, easing, fov (from -> to)
const SHOTS = {
  hookFire: { d: 3.2, p: [[22.55, 1.02, 2.3], [22.85, 1.06, 2.95]], l: [[23.45, 1.25, 4.6], [23.45, 1.3, 4.8]], e: ease, fov: [38, 36] },
  doors: { d: 4.5, p: [[0, 1.62, 36.2], [0, 1.62, 23]], l: [[0, 1.95, 0], [0, 2.1, 0]], e: ease, fov: [55, 55] },
  rotunda: { d: 5.5, p: [[0, 1.6, 13.5], [0, 1.35, 7.2]], l: [[0, 2.3, 0], [0, 15, -1.5]], e: ease, fov: [60, 64] },
  vault: { d: 4.5, p: [[0, 1.62, -13.2], [0, 1.62, -27]], l: [[0, 2.6, -60], [0, 2.5, -60]], e: ease, fov: [55, 55] },
  zoomCoin: { d: 2.4, p: [[-1.3, 1.5, -17.75], [-4.12, 1.45, -17.75]], l: [[-4.5, 1.45, -17.75], [-4.5, 1.45, -17.75]], e: easeIn, fov: [46, 40] },
  pullWall: { d: 4.2, p: [[-4.05, 1.47, -17.75], [-0.9, 1.66, -17.75]], l: [[-4.5, 1.45, -17.75], [-4.9, 1.72, -17.75]], e: easeOut, fov: [40, 52] },
  flames: { d: 3.4, p: [[1.55, 1.95, 3.3], [1.95, 2.0, 2.55]], l: [[2.95, 2.2, 0.9], [2.95, 2.3, 0.9]], e: ease, fov: [44, 42] },
  burnRing: { d: 3.4, p: [[-1.6, 0.55, 3.3], [1.6, 0.55, 3.3]], l: [[0, 0.25, 0.6], [0, 0.25, 0.6]], e: ease, fov: [48, 48] },
  wingTrading: { d: 2.4, p: [[19.5, 1.7, 0.3], [25.5, 1.7, 0.3]], l: [[22.5, 1.85, 5.7], [28.5, 1.85, 5.7]], e: ease, fov: [52, 52] },
  wingAI: { d: 2.4, p: [[-19.5, 1.7, -0.3], [-25.5, 1.7, -0.3]], l: [[-22.5, 1.85, -5.7], [-28.5, 1.85, -5.7]], e: ease, fov: [52, 52] },
  wingMeme: { d: 2.4, p: [[15.5, 1.7, -35.8], [21.5, 1.7, -35.8]], l: [[18.5, 1.85, -29.8], [24.5, 1.85, -29.8]], e: ease, fov: [52, 52] },
  wingBuilders: { d: 2.4, p: [[-15.5, 1.7, -35.2], [-21.5, 1.7, -35.2]], l: [[-18.5, 1.85, -41.2], [-24.5, 1.85, -41.2]], e: ease, fov: [52, 52] },
  liveWalls: { d: 3.4, p: [[20.2, 1.78, 2.2], [27.4, 1.78, 2.2]], l: [[21.7, 1.82, 5.7], [28.9, 1.82, 5.7]], e: (t) => t, fov: [40, 40] },
  ending: { d: 5, p: [[0, 2.4, 2.4], [0, 1.65, 11.5]], l: [[0, 2.4, 0], [0, 4.6, 0]], e: easeOut, fov: [44, 58] },
};

const want = process.argv.slice(2);
const list = Object.entries(SHOTS).filter(([k]) => !want.length || want.includes(k));
const chrome = process.env.LOCALAPPDATA + "\\Google\\Chrome\\Application\\chrome.exe";
const browser = await chromium.launch({ executablePath: chrome, headless: false, args: ["--use-angle=d3d11", "--force_high_performance_gpu", "--window-size=1940,1180", "--disable-background-timer-throttling", "--disable-renderer-backgrounding"] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
page.on("console", (m) => m.type() === "error" && console.log("page:", m.text().slice(0, 160)));
await page.goto("http://localhost:5190/?film&q=high", { waitUntil: "load" });
await page.waitForFunction(() => window.__film && window.__film.ready(), null, { timeout: 180000, polling: 500 });
console.log("museum ready");

let base = 1000;
for (const [name, s] of list) {
  const dir = path.join(OUT, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const n = Math.round(s.d * FPS);
  // warm up at the first frame: walls draw, logos and charts arrive
  for (let w = 0; w < 4; w++) {
    await page.evaluate(([p, l, t]) => window.__film.warm(p, l, t, 12), [s.p[0], s.l[0], base + w]);
    await page.waitForTimeout(900);
  }
  const t0 = Date.now();
  for (let i = 0; i < n; i++) {
    const k = s.e(i / (n - 1));
    const url = await page.evaluate(([p, l, t, fov]) => window.__film.frame(p, l, t, fov), [lerp(s.p[0], s.p[1], k), lerp(s.l[0], s.l[1], k), base + 5 + i / FPS, s.fov[0] + (s.fov[1] - s.fov[0]) * k]);
    writeFileSync(path.join(dir, `f${String(i).padStart(4, "0")}.jpg`), Buffer.from(url.split(",")[1], "base64"));
  }
  execFileSync("ffmpeg", ["-v", "error", "-y", "-framerate", String(FPS), "-i", path.join(dir, "f%04d.jpg"), "-c:v", "libx264", "-crf", "14", "-preset", "slow", "-pix_fmt", "yuv420p", path.join(OUT, name + ".mp4")]);
  console.log(name, n, "frames", ((Date.now() - t0) / 1000).toFixed(1) + "s");
  base += 50;
}
await browser.close();
