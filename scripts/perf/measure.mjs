// Usage: see docs/project/tracks/A1_PERFORMANCE.md.
// A-1 route timing: click → real content ready (not loading UI). Local production build + latency proxy.
// node measure.mjs --label=X --iters=N --profile=mobile|desktop [--cold] ; env BASE, PROXY (control url), DATABASE_URL (direct, for limit reset)
import { createRequire } from "node:module"; import fs from "node:fs";
const require = createRequire(new URL("../../package.json", import.meta.url));
const { chromium } = require("playwright"); const pg = require("pg");
const a = Object.fromEntries(process.argv.slice(2).map((x) => x.replace(/^--/, "").split("=")));
const BASE = process.env.BASE ?? "http://localhost:3200", PROXY = process.env.PROXY ?? "http://127.0.0.1:6544";
const iters = Number(a.iters ?? 5), profile = a.profile ?? "mobile", label = a.label ?? "run";
// Safety: resets local rate-limit counters and expires local PENDING holds between iterations — local DB only.
{ const u = new URL(process.env.DIRECT_DATABASE_URL ?? "postgres://x/none");
  if (!["localhost", "127.0.0.1"].includes(u.hostname) || !/^\/nazir_(dev|test|local)/.test(u.pathname)) { console.error("refusing: local nazir_dev/test DB only"); process.exit(2); } }
const db = new pg.Pool({ connectionString: process.env.DIRECT_DATABASE_URL, max: 1 });
const stats = async (p) => (await fetch(`${PROXY}/${p}`)).json();
const out = []; const THINK_MS = Number(a.think ?? 1000);
async function step(page, name, act, ready, reqs) {
  // user "think time": a person reads the screen before acting (the page has hydrated and idle prefetches ran). Not counted.
  if (!name.endsWith("home") || name.includes("revisit")) await page.waitForTimeout(THINK_MS);
  await stats("reset"); reqs.length = 0;
  const t0 = Date.now(); let tUrl = null; const u0 = page.url();
  const urlWatch = page.waitForURL((u) => u.toString() !== u0, { timeout: 60000 }).then(() => (tUrl = Date.now() - t0)).catch(() => {});
  await act();
  // Ready time is taken IN the page (Date.now, every animation frame) — Playwright's locator polling backs off to
  // hundreds of ms and would inflate short transitions. Date.now (not performance.now) survives full page loads.
  const readyAt = await page.waitForFunction((sel) => { const el = [...document.querySelectorAll(sel)].find((e) => e.checkVisibility?.() ?? e.offsetParent !== null); return el ? Date.now() : false; }, ready, { polling: "raf", timeout: 60000 })
    .then((h) => h.jsonValue())
    .catch(async (e) => { await page.screenshot({ path: `${process.env.SHOTDIR ?? "/tmp"}/fail-${name.replace(/[^a-z]/gi, "_")}.png` }); throw e; });
  const ms = readyAt - t0; const s = await stats("stats");
  const r = { label, profile, name, ms, urlMs: tUrl, reqs: reqs.length, api: reqs.filter((x) => x.includes("/api/")).length, rsc: reqs.filter((x) => x.includes("_rsc=")).length, dbRoundTrips: s.roundTrips, dbConns: s.conns };
  out.push(r); console.log(JSON.stringify(r)); fs.appendFileSync(a.out ?? "results.jsonl", JSON.stringify(r) + "\n");
}
const browser = await chromium.launch();
const users = ["A", "B", "C"];
for (let i = 0; i < iters; i++) {
  await db.query("delete from rate_limit_counters");
  // previous iteration's hold: expire it through the real job (no direct status edits)
  await db.query("update orders set hold_expires_at = now() - interval '1 minute' where status = 'PENDING'");
  await fetch(`${BASE}/api/v1/internal/jobs/expire-orders`, { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
  const ctx = await browser.newContext(profile === "mobile" ? { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 } : { viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage(); const reqs = [];
  page.on("request", (r) => { if (r.url().startsWith(BASE)) reqs.push(r.url()); });
  if (profile === "mobile") { const c = await ctx.newCDPSession(page); await c.send("Emulation.setCPUThrottlingRate", { rate: 4 }); }
  const tag = i === 0 && "cold" in a ? "cold:" : "";
  await step(page, tag + "home", () => page.goto(BASE + "/"), '[data-booking-state="on-sale"]', reqs);
  await step(page, tag + "home→booking", () => page.locator('[data-booking-state="on-sale"]').filter({ visible: true }).first().click(), 'button[data-state="ON_SALE"]', reqs);
  await page.locator('button[data-state="ON_SALE"]').first().click();
  await step(page, tag + "booking→verify", () => page.locator('button:has-text("다음")').filter({ visible: true }).first().click(), '[data-action="start-verify"]', reqs);
  await step(page, tag + "verify→mockIdentity", () => page.locator('[data-action="start-verify"]').filter({ visible: true }).first().click(), `button[value="success:${users[i % 3]}"]`, reqs);
  await step(page, tag + "identity→complete", () => page.locator(`button:has-text("테스트사용자${users[i % 3]}")`).click(), '[data-action="to-seats"]', reqs);
  await step(page, tag + "complete→seats", () => page.locator('[data-action="to-seats"]').filter({ visible: true }).first().click(), '[data-venue-grid] button[data-state="AVAILABLE"][aria-disabled="false"]', reqs);
  const seats = page.locator('[data-venue-grid] button[data-state="AVAILABLE"][aria-disabled="false"]');
  await seats.nth((i * 7) % 40).click();
  await step(page, tag + "seats→order", () => page.locator('[data-action="hold"]').filter({ visible: true }).first().click(), 'section[aria-labelledby="order-info"], section[data-status]', reqs);
  await step(page, tag + "order→orders", () => page.goto(BASE + "/orders"), "[data-order-row]", reqs);
  await step(page, tag + "orders→detail", () => page.locator('[data-order-row] a, a[data-order-row]').first().click(), "section[data-status]", reqs);
  await step(page, tag + "back→orders", () => page.goBack(), "[data-order-row]", reqs);
  await step(page, tag + "revisit home", () => page.goto(BASE + "/"), '[data-booking-state="on-sale"]', reqs);
  await step(page, tag + "home→booking(2nd)", () => page.locator('[data-booking-state="on-sale"]').filter({ visible: true }).first().click(), 'button[data-state="ON_SALE"]', reqs);
  await ctx.close();
}
await browser.close(); await db.end();

