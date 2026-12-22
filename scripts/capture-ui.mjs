// 1920x1080 stills of the museum's UI for the Composites film. Usage: node scripts/capture-ui.mjs (dev server on 5194)
import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const OUT = path.resolve(import.meta.dirname, "../../public/museum-ui");
mkdirSync(OUT, { recursive: true });
const BASE = process.env.MUSEUM_URL ?? "http://localhost:5194";
const FILL = ["BLOB", "LEASH", "Troy", "HERMES", "EQTR", "UNSEEN", "LiquidV", "IMG"];
const chrome = process.env.LOCALAPPDATA + "\\Google\\Chrome\\Application\\chrome.exe";
const browser = await chromium.launch({ executablePath: chrome, headless: false, args: ["--use-angle=d3d11", "--force_high_performance_gpu", "--window-size=1940,1180"] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });
page.on("pageerror", (e) => console.log("page:", e.message.slice(0, 160)));
await page.goto(`${BASE}/?film=shop&enter&q=high&at=21.6,1.4,-118,8`, { waitUntil: "load" });
await page.waitForFunction(() => window.__film && window.__film.ready(), null, { timeout: 180000, polling: 500 });
await page.evaluate(() => { const s = document.createElement("style"); s.textContent = "body .toasts{display:flex!important}"; document.head.appendChild(s); });
for (let w = 0; w < 5; w++) { await page.evaluate(([t]) => window.__film.warm(t, 10), [100 + w]); await page.waitForTimeout(900); }
await page.waitForFunction(() => window.__st.getState().idx, null, { timeout: 60000 });
const set = (js) => page.evaluate(js);
const shot = async (name, wait = 1200) => { await page.evaluate(() => window.__film.step(120)); await page.waitForTimeout(wait); await page.screenshot({ path: path.join(OUT, name + ".png") }); console.log("shot", name); };

await set(`(() => { const st = window.__st; const toks = Object.values(st.getState().tokens); st.setState({ cart: ${JSON.stringify(FILL)}.map((s) => toks.find((t) => t.symbol === s)).filter(Boolean).map((t) => ({ address: t.address, addedAt: Date.now() })) }); })()`);
await set(`window.__film.step(120)`);
await page.addStyleTag({ content: "canvas{visibility:hidden!important} html,body,#root{background:transparent!important}" });
const el = async (name, sel, i = 0) => { const b = await page.locator(sel).nth(i).evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }); await page.screenshot({ path: path.join(OUT, "x-" + name + ".png"), clip: b, omitBackground: true }); console.log("el", name); };
await page.waitForTimeout(2500); await el("cartbar", ".cartbar-in");
await set(`window.__st.setState({ toasts: [{ id: 999, kicker: "The museum re-ranked", title: "VANTA took M10's place", text: "Every index carries on, unbroken." }] })`);
await page.waitForTimeout(1500); await el("toast", ".toasts > *");
await set(`window.__st.setState({ toasts: [], checkout: true })`); await page.waitForTimeout(5000);
await page.screenshot({ path: path.join(OUT, "x-checkout.png") });
console.log(await page.evaluate(() => [...document.querySelectorAll("[class*=ck]")].slice(0, 60).map((e) => { const r = e.getBoundingClientRect(); return e.className + ":" + [r.x, r.y, r.width, r.height].map(Math.round); }).join(" | ")));
await browser.close();
