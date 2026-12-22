// Through the real UI on the fork: launch a basket and trade a token, counting the wallet prompts. Usage: node scripts/e2e-onesig.mjs [batch]
import { chromium } from "playwright-core";
const S = process.env.SHOTS ?? "."; const BATCH = process.argv.includes("batch"), PHONE = process.argv.includes("phone");
const rpc = (method, params = []) => fetch("http://127.0.0.1:8548", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).then((r) => r.json());
const ADDR = "0x" + [...crypto.getRandomValues(new Uint8Array(20))].map((x) => x.toString(16).padStart(2, "0")).join("");
await rpc("anvil_impersonateAccount", [ADDR]); await rpc("anvil_setBalance", [ADDR, "0x4563918244f40000"]); // 5 HYPE
const b = await chromium.launch({ executablePath: process.env.LOCALAPPDATA + "\\Google\\Chrome\\Application\\chrome.exe", headless: false, args: ["--use-angle=d3d11"] });
const ctx = await b.newContext(PHONE ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : { viewport: { width: 1440, height: 900 } });
await ctx.addInitScript(([addr, batch]) => {
  window.__prompts = [];
  const call = (method, params) => fetch("http://127.0.0.1:8548", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).then((r) => r.json()).then((j) => { if (j.error) throw Object.assign(new Error(j.error.message), j.error); return j.result; });
  const provider = { on() {}, removeListener() {}, async request({ method, params }) {
    if (method === "eth_requestAccounts" || method === "eth_accounts") return [addr];
    if (method === "eth_chainId") return "0x1863d"; if (method === "wallet_switchEthereumChain") return null;
    if (method === "wallet_getCapabilities") { if (!batch) throw Object.assign(new Error("Method not found"), { code: -32601 }); return { "0x1863d": { atomic: { status: "supported" } } }; }
    if (method === "wallet_sendCalls") { window.__prompts.push("batch of " + params[0].calls.length); window.__h = []; for (const c of params[0].calls) { const h = await call("eth_sendTransaction", [{ from: addr, to: c.to, data: c.data, value: c.value ?? "0x0" }]); window.__h.push(h); } return { id: "0x1" }; }
    if (method === "wallet_getCallsStatus") { const receipts = []; for (const h of window.__h) { const r = await call("eth_getTransactionReceipt", [h]); if (!r) return { status: 100 }; receipts.push(r); } return { status: 200, receipts }; }
    if (method === "eth_sendTransaction") { window.__prompts.push("tx to " + params[0].to.slice(0, 8)); return call(method, params); }
    return call(method, params ?? []);
  } };
  const ann = () => dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info: { uuid: "t", name: "Test Wallet", rdns: "test.wallet", icon: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>" }, provider }) }));
  addEventListener("eip6963:requestProvider", ann); ann();
}, [ADDR, BATCH]);
await ctx.route("http://127.0.0.1:8799/**", async (r) => { const q = await fetch(r.request().url().replace("http://127.0.0.1:8799", "https://montramuseum.fun")); r.fulfill({ status: q.status, headers: { "access-control-allow-origin": "*", "content-type": "application/json" }, body: await q.text() }); });
const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => m.type() === "error" && !/ERR_CONNECTION_REFUSED/.test(m.text()) && errs.push(m.text().slice(0, 200)));
await p.goto("http://localhost:5194/?enter&at=24.4,1.2,180,8"); await p.waitForFunction(() => window.__st?.getState().ready && window.__shop, null, { timeout: 60000 }); await p.waitForTimeout(3500);
const prompts = () => p.evaluate(() => window.__prompts.splice(0));
// ---- trade
const LEASH = "0x0d442948a8748f0296af853c85ec054d875c010f", BLOB = "0x547a2a9c5af6e4372ead794e80eaf3f42dbbaaac";
await p.evaluate((a) => window.__st.setState({ trade: { address: a, side: "buy" } }), BLOB); await p.waitForTimeout(2500);
await p.screenshot({ path: `${S}/e-trade0.png` });
await p.locator(".tr .wal-btn").click(); await p.waitForTimeout(500); await p.locator(".tr .wal-pop button", { hasText: "Test Wallet" }).click();
await p.locator(".tr-go:not([disabled])").waitFor({ timeout: 20000 }); await p.screenshot({ path: `${S}/e-trade1.png` });
await p.locator(".tr-go").click(); await p.locator(".tr-ok, .tr .lx-err").first().waitFor({ timeout: 30000 }); console.log("BUY", await p.locator(".tr-ok, .tr .lx-err").first().innerText(), "| prompts:", await prompts());
for (const n of [1, 2]) { if (n === 1) await p.getByRole("tab", { name: "Sell" }).click(); await p.waitForTimeout(600); await p.locator(".tr-quick button", { hasText: n === 1 ? "50%" : "All" }).click(); await p.locator(".tr-go:not([disabled])").waitFor({ timeout: 20000 }); await p.waitForTimeout(1500); if (n === 1) await p.screenshot({ path: `${S}/e-trade2.png` });
  await p.locator(".tr-go").click(); await p.waitForFunction(() => !document.querySelector(".tr-spin") && document.querySelector(".tr-ok, .tr .lx-err"), null, { timeout: 40000 }); console.log("SELL", n, await p.locator(".tr-ok, .tr .lx-err").first().innerText(), "| prompts:", await prompts()); }
await p.keyboard.press("Escape");
// ---- launch
await p.evaluate(() => { const st = window.__st, t = Object.values(st.getState().tokens); st.setState({ trade: null, cart: ["BLOB", "LEASH", "Troy", "HERMES", "EQTR", "UNSEEN", "LiquidV", "IMG"].map((s) => t.find((x) => x.symbol === s)).filter(Boolean).map((x) => ({ address: x.address, addedAt: 1 })), checkout: true }); });
const L = PHONE ? p.locator(".co-mfoot .btn-gold") : p.locator(".ck-launch"); await p.waitForTimeout(2500); await L.waitFor(); await p.waitForFunction((s) => !document.querySelector(s)?.disabled, PHONE ? ".co-mfoot .btn-gold" : ".ck-launch", { timeout: 30000 }); await p.screenshot({ path: `${S}/e-launch0.png` });
const t0 = Date.now(); await L.click(); await p.waitForTimeout(900); await p.screenshot({ path: `${S}/e-launch1.png` });
await p.locator(".lx-addr, .lx .lx-err").first().waitFor({ timeout: 60000 }); console.log("LAUNCH", await p.locator(".lx-addr, .lx .lx-err").first().innerText(), "in", ((Date.now() - t0) / 1000).toFixed(1) + "s | prompts:", await prompts()); await p.waitForTimeout(1500); await p.screenshot({ path: `${S}/e-launch2.png` });
console.log("holds:", (await p.locator(".lx-body .body").first().innerText()).slice(0, 60), "| errors", errs.slice(0, 4)); await b.close();
