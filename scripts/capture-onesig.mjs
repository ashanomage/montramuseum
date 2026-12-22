// Crisp 2x cut-outs of the trade panel and the one-signature launch, from the real UI on the fork, for the film.
// Needs the museum-fork dev server (5194) and anvil (8548). Usage: node scripts/capture-onesig.mjs
import path from "node:path";
import { chromium } from "playwright-core";

const OUT = path.resolve(import.meta.dirname, "../../public-shop/ui");
const RPC = "http://127.0.0.1:8548";
const rpc = (method, params = []) => fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).then((r) => r.json());
const ADDR = "0x" + [...crypto.getRandomValues(new Uint8Array(20))].map((x) => x.toString(16).padStart(2, "0")).join("");
await rpc("anvil_impersonateAccount", [ADDR]);
await rpc("anvil_setBalance", [ADDR, "0x4563918244f40000"]);

const browser = await chromium.launch({ executablePath: process.env.LOCALAPPDATA + "\\Google\\Chrome\\Application\\chrome.exe", headless: false, args: ["--use-angle=d3d11"] });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });
await ctx.route("http://127.0.0.1:8799/**", async (r) => {
  const q = await fetch(r.request().url().replace("http://127.0.0.1:8799", "https://montramuseum.fun"));
  r.fulfill({ status: q.status, headers: { "access-control-allow-origin": "*", "content-type": "application/json" }, body: await q.text() });
});
await ctx.addInitScript(([addr, url]) => {
  const call = async (method, params) => {
    const j = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).then((r) => r.json());
    if (j.error) throw new Error(j.error.message);
    return j.result;
  };
  const provider = {
    on() {}, removeListener() {},
    async request({ method, params }) {
      if (method === "eth_requestAccounts" || method === "eth_accounts") return [addr];
      if (method === "eth_chainId") return "0x1863d";
      if (method === "wallet_switchEthereumChain") return null;
      if (method === "wallet_getCapabilities") throw new Error("Method not found");
      if (method === "eth_sendTransaction") await new Promise((r) => setTimeout(r, 3500)); // the wallet's window is open
      return call(method, params ?? []);
    },
  };
  const announce = () => dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: { info: { uuid: "t", name: "Your wallet", rdns: "film.wallet", icon: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>" }, provider } }));
  addEventListener("eip6963:requestProvider", announce);
  announce();
}, [ADDR, RPC]);

const page = await ctx.newPage();
await page.goto("http://localhost:5194/?enter&at=24.4,1.2,180,8");
await page.waitForFunction(() => window.__st?.getState().ready && window.__shop, null, { timeout: 60000 });
await page.waitForTimeout(3000);
const cut = async (name, sel) => {
  const clip = await page.locator(sel).first().evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
  await page.screenshot({ path: path.join(OUT, name + ".png"), clip });
  console.log(name, Math.round(clip.width), Math.round(clip.height));
};

// the trade panel at the Pantheon exhibit: ready to buy, then bought
await page.evaluate(() => { const st = window.__st; const t = Object.values(st.getState().tokens).find((x) => x.symbol.toUpperCase() === "PANTHEON"); st.setState({ toasts: [], trade: { address: t.address, side: "buy" } }); });
await page.locator(".tr .wal-btn").click();
await page.waitForTimeout(500);
await page.locator(".tr .wal-pop button", { hasText: "Your wallet" }).click();
await page.locator(".tr-go:not([disabled])").waitFor({ timeout: 20000 });
await page.waitForTimeout(1200);
await cut("trade-ready", ".tr");
await page.locator(".tr-go").click();
await page.waitForTimeout(1800);
await cut("trade-sign", ".tr");
await page.locator(".tr-ok").waitFor({ timeout: 30000 });
await page.waitForTimeout(800);
await cut("trade-done", ".tr");
console.log(await page.locator(".tr-ok").innerText());

// the launch: waiting for its one signature
await page.evaluate(() => {
  const st = window.__st, all = Object.values(st.getState().tokens);
  const cart = ["BLOB", "LEASH", "Troy", "HERMES", "EQTR", "UNSEEN", "LiquidV", "IMG"].map((s) => all.find((x) => x.symbol === s)).filter(Boolean).map((x) => ({ address: x.address, addedAt: 1 }));
  st.setState({ trade: null, toasts: [], cart, checkout: true });
});
await page.waitForFunction(() => document.querySelector(".ck-launch") && !document.querySelector(".ck-launch").disabled, null, { timeout: 30000 });
await page.locator(".ck-launch").click();
await page.locator(".lx-one li.on", { hasText: "Sign once" }).waitFor({ timeout: 20000 });
await page.waitForTimeout(700);
await cut("launch-sign", ".lx");
await browser.close();
