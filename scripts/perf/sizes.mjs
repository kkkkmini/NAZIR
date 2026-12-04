// Bytes by type on first (cold-cache) load of each page. node sizes.mjs <label> <out>
import { createRequire } from "node:module"; import fs from "node:fs";
const require = createRequire(new URL("../../package.json", import.meta.url)); const { chromium } = require("playwright");
const BASE = "http://localhost:3200"; const [label, out] = process.argv.slice(2);
const b = await chromium.launch();
for (const [name, path, ready] of [["home", "/", '[data-booking-state="on-sale"]'], ["booking", "/booking", 'button[data-state="ON_SALE"]'], ["verify", "/booking/verify", '[data-action="start-verify"], main'], ["orders", "/orders", "main"]]) {
  for (const width of [375, 1280]) {
    const ctx = await b.newContext({ viewport: { width, height: 850 } }); const p = await ctx.newPage(); const c = await ctx.newCDPSession(p);
    await c.send("Network.enable"); const types = {}; const reqT = new Map(); let n = 0;
    c.on("Network.responseReceived", (e) => reqT.set(e.requestId, e.type));
    c.on("Network.loadingFinished", (e) => { const t = reqT.get(e.requestId) ?? "Other"; types[t] = (types[t] ?? 0) + e.encodedDataLength; n++; });
    await p.goto(BASE + path, { waitUntil: "load" }); await p.locator(ready).first().waitFor(); await p.waitForTimeout(1500);
    const r = { label, name, width, requests: n, ...Object.fromEntries(Object.entries(types).map(([k, v]) => [k, Math.round(v / 1024)])) };
    console.log(JSON.stringify(r)); fs.appendFileSync(out, JSON.stringify(r) + "\n"); await ctx.close();
  }
}
await b.close();
