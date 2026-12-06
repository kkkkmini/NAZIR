/**
 * Track A-1 customer E2E — reproducible browser scenarios against a LOCAL stack (never a shared/preview/production DB).
 *
 * Prerequisites (see docs/project/tracks/A1_CUSTOMER_FRONTEND.md §E2E):
 *   - local PostgreSQL with migrations + `npx tsx scripts/a1-local-lumina-test-data.ts`
 *   - `.env.local` with NAZIR_RUNTIME_ENV=local, NAZIR_CATALOG_SOURCE=db, NAZIR_IDENTITY_FLOW=live, mock identity + mock payment
 *   - app running: `npx next dev -p 3100` (or `next start`)
 * Run:  set -a; . ./.env.local; set +a; node e2e/a1/run.mjs [--only=name,...] [--shots=dir]
 *
 * Payments: the browser never pays here. "Mock harness" scenarios finish a real order through the real server payment
 * flow with scripts/a1-local-mock-pay.ts (separate process). Toss Sandbox payment-window checks are NOT part of this
 * suite — they need Toss test keys in a protected Preview (Track F/D).
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const pg = require("pg");

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3100";
const DB = process.env.DATABASE_URL ?? "";
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, "").split("=")));
const ONLY = args.only ? new Set(args.only.split(",")) : null;
const SHOTS = args.shots ?? join(tmpdir(), "nazir-a1-e2e");
mkdirSync(SHOTS, { recursive: true });

// Safety: local database only.
const dbUrl = new URL(DB);
if (!["localhost", "127.0.0.1"].includes(dbUrl.hostname) || !/^\/nazir_(dev|test|local)/.test(dbUrl.pathname) || !["local", "test"].includes(process.env.NAZIR_RUNTIME_ENV ?? "")) {
  console.error("refusing: E2E runs only against a local nazir_dev/test database with NAZIR_RUNTIME_ENV=local|test");
  process.exit(2);
}
const db = new pg.Pool({ connectionString: DB, max: 2 });
const q = async (sql, params = []) => (await db.query(sql, params)).rows;

const results = [];
const check = (name, cond, extra = "") => {
  results.push({ name, ok: Boolean(cond), extra: String(extra) });
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${extra ? `  — ${extra}` : ""}`);
};
const shot = (p, name, full = false) => p.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: full });
const SEL_KEY = "nazir.booking.selectedSessionId";

async function newPage(browser, width = 375) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 } });
  const p = await ctx.newPage();
  p.setDefaultNavigationTimeout(120_000);
  p.on("pageerror", (e) => console.log("  pageerror:", e.message.slice(0, 160)));
  return { ctx, p };
}
/** Mock identity (local/test only): start verification and pick a test user. */
async function verify(p, user) {
  await p.locator('[data-action="start-verify"], [data-action="start-lookup"]').filter({ visible: true }).first().click();
  await p.waitForURL(/identity\/mock/);
  await p.locator(`button:has-text("테스트사용자${user}")`).click();
  await p.waitForURL(/identity\/complete/);
  await p.waitForLoadState("networkidle");
}
async function seatsAs(browser, user, sessionId, width = 375) {
  const { ctx, p } = await newPage(browser, width);
  await p.addInitScript(([k, id]) => { try { sessionStorage.setItem(k, id); } catch {} }, [SEL_KEY, sessionId]);
  await p.goto(`${BASE}/booking/verify`, { waitUntil: "networkidle" });
  await verify(p, user);
  await p.goto(`${BASE}/booking/seats?session=${sessionId}`, { waitUntil: "networkidle" });
  await p.waitForSelector("[data-venue-grid]");
  return { ctx, p };
}
const avail = (p) => p.locator('[data-venue-grid] button[data-state="AVAILABLE"][aria-disabled="false"]');
/** First session (from `prefer`) where this test user has no active order — earlier local runs may leave protected ones. */
async function seatsFree(browser, user, sessions, prefer = 0, width = 375) {
  const order = [...sessions.slice(prefer), ...sessions.slice(0, prefer)];
  const { ctx, p } = await seatsAs(browser, user, order[0], width);
  for (const s of order) {
    if (s !== order[0]) await p.goto(`${BASE}/booking/seats?session=${s}`, { waitUntil: "networkidle" });
    if ((await avail(p).count()) > 0) return { ctx, p, sessionId: s };
  }
  throw new Error(`no session without an active order for user ${user}`);
}
async function hold(p) {
  await p.locator('[data-action="hold"]').filter({ visible: true }).first().click();
  await Promise.race([p.waitForURL(/booking\/order\?orderId=/, { timeout: 15000 }), p.waitForSelector("[data-notice=error]", { timeout: 15000 })]).catch(() => {});
  return new URL(p.url()).searchParams.get("orderId");
}
async function api(p, method, path, body, extraHeaders = {}) {
  return p.evaluate(async ([method, path, body, extra]) => {
    const t = await (await fetch("/api/v1/bootstrap", { credentials: "same-origin" })).json();
    const r = await fetch(`/api/v1${path}`, { method, credentials: "same-origin", headers: { "content-type": "application/json", "x-csrf-token": t.csrfToken, ...extra }, body: body ? JSON.stringify(body) : undefined });
    let j = null;
    try { j = await r.json(); } catch {}
    return { status: r.status, body: j };
  }, [method, path, body, extraHeaders]);
}
const cancel = (p, id) => api(p, "POST", `/orders/${id}/cancel`, {});
/** "unknown" that the server's targeted recovery later resolves (same in-memory PG process). */
function payUnknownThenRecover(orderId) {
  const child = spawn("npx", ["tsx", "scripts/a1-local-mock-pay.ts", orderId, "unknown", "--recover-on-stdin"], { env: process.env, stdio: ["pipe", "pipe", "inherit"] });
  const lines = [];
  let wake = null;
  child.stdout.on("data", (d) => { for (const l of d.toString().split("\n")) if (l.startsWith("{")) { lines.push(JSON.parse(l)); wake?.(); } });
  const next = (n) => new Promise((res) => { const f = () => (lines.length >= n ? res(lines[n - 1]) : (wake = f)); f(); });
  return { first: () => next(1), recover: async () => { child.stdin.write("recover\n"); child.stdin.end(); return next(3); } };
}
const pay = (orderId, mode) => JSON.parse(execFileSync("npx", ["tsx", "scripts/a1-local-mock-pay.ts", orderId, mode], { env: process.env }).toString().trim().split("\n").pop());
async function expirePending() {
  await q("update orders set hold_expires_at = now() - interval '1 minute' where status = 'PENDING'");
  const r = await fetch(`${BASE}/api/v1/internal/jobs/expire-orders`, { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
  return r.status;
}
/** Local only: clear rate-limit counters so repeated runs/scenarios are independent (policy itself is untouched). */
const resetLimits = () => q("delete from rate_limit_counters");
const run = (name) => {
  const on = !ONLY || ONLY.has(name);
  if (on) console.log(`\n# ${name}`);
  return on;
};

const browser = await chromium.launch();
try {
  console.log(`expire leftovers: job ${await expirePending()}`);
  const sessions = (await q("select ss.id from show_sessions ss join shows s on s.id = ss.show_id where s.slug = 'nazir' order by ss.starts_at")).map((r) => r.id);
  check("6 sessions loaded", sessions.length === 6, sessions.length);

  if (run("integrity")) {
    await resetLimits();
    const { ctx, p } = await newPage(browser);
    for (const s of sessions) {
      const j = await (await p.request.get(`${BASE}/api/v1/sessions/${s}/seats`)).json();
      const seats = j.seats ?? [];
      const ok = seats.length === 200 && new Set(seats.map((x) => x.id)).size === 200 && new Set(seats.map((x) => x.key)).size === 200 && seats.every((x) => x.price === 40000) && j.seatMap?.version === "lumina-final_250407-basic";
      check(`integrity ${s.slice(0, 8)}: 200 seats, unique id/key, 40,000원, version`, ok, `blocked=${seats.filter((x) => x.status === "BLOCKED").length}`);
    }
    await ctx.close();
  }

  if (run("landing")) {
    await resetLimits();
    for (const w of [320, 375, 390, 1280]) {
      const { ctx, p } = await newPage(browser, w);
      await p.goto(BASE, { waitUntil: "networkidle" });
      const state = await p.locator("[data-booking-state]").first().getAttribute("data-booking-state");
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      check(`landing ${w}px: CTA on-sale, 6 sessions, price, no horizontal overflow`, state === "on-sale" && (await p.locator("[data-session-state]").count()) === 6 && (await p.locator("[data-price]").textContent()).includes("40,000원") && !overflow);
      await shot(p, `01-landing-${w}`, true);
      await ctx.close();
    }
  }

  if (run("boundaries")) {
    await resetLimits();
    const { ctx, p } = await seatsAs(browser, "A", sessions[2]);
    check("seat map: 200 drawn, 171 selectable (+ held/sold)", (await p.locator("[data-venue-grid] [data-seat]").count()) === 200, `available=${await avail(p).count()}`);
    await shot(p, "02-seats-375");
    for (let i = 0; i < 11; i++) await avail(p).nth(i).click();
    check("11th seat refused in UI (10 selected)", (await p.locator('[data-venue-grid] button[aria-pressed="true"]').count()) === 10);
    check("total shows 400,000원", (await p.locator("aside").last().textContent()).includes("400,000원"));
    await shot(p, "03-seats-10-selected-375");
    const id10 = await hold(p);
    check("10 seats → order (server)", id10 && (await q("select count(*)::int n from order_items where order_id = $1", [id10]))[0].n === 10);
    const r11 = await p.evaluate(async (sid) => {
      const t = await (await fetch("/api/v1/bootstrap")).json();
      const ids = (await (await fetch(`/api/v1/sessions/${sid}/seats`)).json()).seats.filter((s) => s.status === "AVAILABLE").slice(0, 11).map((s) => s.id);
      const r = await fetch("/api/v1/orders", { method: "POST", headers: { "content-type": "application/json", "x-csrf-token": t.csrfToken, "idempotency-key": crypto.randomUUID() }, body: JSON.stringify({ sessionId: sid, sessionSeatIds: ids }) });
      return r.status;
    }, sessions[3]);
    check("11 seats rejected by server", r11 === 400, r11);
    await p.goto(`${BASE}/booking/seats?session=${sessions[2]}`, { waitUntil: "networkidle" });
    check("active order: selection disabled + notice", (await p.locator('[data-venue-grid] button[data-state="AVAILABLE"][aria-disabled="true"]').count()) > 0);
    await shot(p, "04-active-order-375");
    check("cancel order (seat change = cancel + rebook)", (await cancel(p, id10)).status === 200);
    await p.goto(`${BASE}/booking/seats?session=${sessions[2]}`, { waitUntil: "networkidle" });
    await avail(p).nth(0).click();
    const id1 = await hold(p);
    check("1 seat → order after cancel", id1 && (await q("select count(*)::int n from order_items where order_id = $1", [id1]))[0].n === 1);
    if (!id1) throw new Error("boundaries: no order to expire");
    await q("update orders set hold_expires_at = now() - interval '1 minute' where id = $1", [id1]);
    await expirePending();
    check("hold expiry → EXPIRED", (await q("select status from orders where id = $1", [id1]))[0].status === "EXPIRED");
    await p.goto(`${BASE}/booking/orders/${id1}/result`, { waitUntil: "networkidle" });
    check("expired result page", (await p.locator("[data-status]").first().getAttribute("data-status")) === "EXPIRED");
    await shot(p, "05-expired-375", true);
    await ctx.close();
  }

  if (run("refresh")) {
    await resetLimits();
    // Q-031: 5 s refresh, selection kept, taken seat deselected with notice, background pause, 429/network handling.
    const a = await seatsAs(browser, "A", sessions[4]);
    const c = await seatsAs(browser, "C", sessions[4]);
    let calls = 0;
    a.p.on("request", (r) => { if (r.url().includes(`/sessions/${sessions[4]}/seats`)) calls++; });
    const keys = await avail(a.p).evaluateAll((els) => els.slice(20, 23).map((e) => e.getAttribute("data-seat")));
    for (const k of keys) await a.p.locator(`[data-venue-grid] button[data-seat="${k}"]`).click();
    await c.p.locator(`[data-venue-grid] button[data-seat="${keys[0]}"]`).click();
    const cid = await hold(c.p);
    check("other buyer took one of A's seats", Boolean(cid));
    await a.p.waitForSelector("[data-failed-seats]", { timeout: 9000 }).catch(() => {});
    const pressed = await a.p.locator('[data-venue-grid] button[aria-pressed="true"]').count();
    check("within one refresh: taken seat deselected, other 2 kept, notice shown", pressed === 2 && (await a.p.locator("[data-failed-seats]").count()) === 1, `pressed=${pressed}`);
    await shot(a.p, "06-refresh-deselected-375");
    calls = 0;
    await a.p.waitForTimeout(11_000);
    check("refresh cadence ≈ 5 s (2 calls in 11 s)", calls >= 2 && calls <= 3, `calls=${calls}`);
    await a.p.evaluate(() => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }); document.dispatchEvent(new Event("visibilitychange")); });
    calls = 0;
    await a.p.waitForTimeout(11_000);
    check("background (hidden): no requests", calls === 0, `calls=${calls}`);
    await a.p.evaluate(() => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" }); document.dispatchEvent(new Event("visibilitychange")); });
    await a.p.waitForTimeout(1200);
    check("return to foreground: immediate refresh", calls >= 1, `calls=${calls}`);
    await a.p.route(`**/api/v1/sessions/${sessions[4]}/seats`, (r) => r.fulfill({ status: 429, headers: { "retry-after": "20" }, body: '{"error":{"code":"RATE_LIMITED"}}' }));
    await a.p.waitForSelector('[data-refresh="rate-limited"]', { timeout: 8000 }).catch(() => {});
    check("429: rate-limited notice, selection kept", (await a.p.locator('[data-refresh="rate-limited"]').count()) === 1 && (await a.p.locator('[data-venue-grid] button[aria-pressed="true"]').count()) === 2);
    await a.p.unroute(`**/api/v1/sessions/${sessions[4]}/seats`);
    await a.p.route(`**/api/v1/sessions/${sessions[4]}/seats`, (r) => r.abort());
    await a.p.evaluate(() => window.dispatchEvent(new Event("focus")));
    await a.p.waitForSelector('[data-refresh="network"]', { timeout: 8000 }).catch(() => {});
    check("network failure: notice, last state kept, selection kept", (await a.p.locator('[data-refresh="network"]').count()) === 1 && (await a.p.locator('[data-venue-grid] button[aria-pressed="true"]').count()) === 2);
    await shot(a.p, "07-refresh-network-375");
    await a.p.unroute(`**/api/v1/sessions/${sessions[4]}/seats`);
    if (cid) await cancel(c.p, cid);
    await a.ctx.close();
    await c.ctx.close();
  }

  if (run("race")) {
    await resetLimits();
    const a = await seatsFree(browser, "A", sessions, 5);
    const c = await seatsFree(browser, "C", sessions, sessions.indexOf(a.sessionId));
    if (c.sessionId !== a.sessionId) throw new Error("race: no session free for both A and C");
    const key = await avail(a.p).nth(7).getAttribute("data-seat");
    await a.p.locator(`[data-venue-grid] button[data-seat="${key}"]`).click();
    await c.p.locator(`[data-venue-grid] button[data-seat="${key}"]`).click();
    const [ia, ic] = await Promise.all([hold(a.p), hold(c.p)]);
    check("race on one seat: exactly one order", Boolean(ia) !== Boolean(ic), `A=${Boolean(ia)} C=${Boolean(ic)}`);
    const loser = ia ? c.p : a.p;
    check("race loser: notice, no order", (await loser.locator("[data-notice=error]").count()) === 1);
    await shot(loser, "08-race-loser-375");
    if (ia) await cancel(a.p, ia);
    if (ic) await cancel(c.p, ic);
    await a.ctx.close();
    await c.ctx.close();
  }

  if (run("map")) {
    await resetLimits();
    for (const w of [320, 390, 1280]) {
      const { ctx, p } = await seatsAs(browser, "B", sessions[0], w);
      await p.locator('[data-zoom="2"]').click();
      const box = await p.locator("[data-venue-grid] button[data-state]").first().boundingBox();
      check(`map ${w}px: "크게" seat ≥ 40px touch target`, box && box.width >= 39.5, box?.width);
      await p.locator('[data-zoom="0"]').click();
      const fits = await p.evaluate(() => { const el = document.querySelector("[data-seat-scroll]"); return el.scrollWidth <= el.clientWidth + 1; });
      check(`map ${w}px: "전체" shows whole hall without horizontal scroll`, fits, fits);
      const numbersShown = await p.evaluate(() => [...document.querySelectorAll("[data-venue-grid] button[data-state]")].some((b) => b.textContent.trim() !== ""));
      check(`map ${w}px: "전체" hides seat numbers`, !numbersShown);
      await shot(p, `09-map-overview-${w}`);
      if ((await p.locator("[data-tap-zoom]").count()) > 0) {
        // 선택 1석 → 전체 → 다른 좌석 누름 = 확대(선택 아님), 기존 선택 유지
        await p.locator('[data-zoom="1"]').click();
        await avail(p).nth(5).click();
        await p.locator('[data-zoom="0"]').click();
        const target = p.locator('[data-venue-grid] button[data-state="AVAILABLE"][aria-pressed="false"]').nth(40);
        const key = await target.getAttribute("data-seat");
        await target.click();
        await p.waitForTimeout(400);
        const zoomed = await p.locator("[data-seat-scroll]").getAttribute("data-zoom-level");
        const stillOne = await p.locator('[data-venue-grid] button[aria-pressed="true"]').count();
        const focused = await p.evaluate(() => document.activeElement?.getAttribute("data-seat"));
        check(`map ${w}px: overview tap zooms to the area (no mis-select), selection kept`, zoomed === "1" && stillOne === 1 && focused === key, { zoomed, stillOne, focused, key });
        await p.locator('[data-venue-grid] button[aria-pressed="true"]').first().click();
      }
      await p.locator('[data-zoom="1"]').click();
      check(`map ${w}px: overview minimap present`, (await p.locator("[data-overview]").count()) === 1);
      await shot(p, `09-map-${w}`);
      await ctx.close();
    }
  }

  if (run("payment")) {
    await resetLimits();
    // Mock harness (server flow) — NOT a Toss payment window.
    for (const [mode, user, idx, expect] of [["approve", "B", 1, "PAID"], ["decline", "C", 0, "PENDING"], ["unknown", "A", 5, "PAYMENT_CONFIRMING"]]) {
      const { ctx, p } = await seatsFree(browser, user, sessions, idx);
      await avail(p).nth(0).click();
      await avail(p).nth(1).click();
      const id = await hold(p);
      if (!id) throw new Error(`payment ${mode}: no order`);
      const harness = mode === "unknown" ? payUnknownThenRecover(id) : null;
      const r = harness ? await harness.first() : pay(id, mode);
      await p.goto(`${BASE}/booking/orders/${id}/result?return=${mode === "decline" ? "fail" : "success"}`, { waitUntil: "networkidle" });
      const st = await p.locator("[data-status]").first().getAttribute("data-status");
      check(`mock harness ${mode}: result page shows server state ${expect}`, st === expect && r?.orderStatus === expect, st);
      await shot(p, `10-pay-${mode}-result-375`, true);
      if (harness) {
        const rec = await harness.recover();
        await p.waitForSelector('[data-status="PAID"]', { timeout: 20000 }).catch(() => {});
        check("unknown → server recovery → result page polls to PAID by itself", rec.orderStatus === "PAID" && (await p.locator('[data-status="PAID"]').count()) === 1, `${rec.recovery} ${rec.orderStatus}`);
      }
      await p.goto(`${BASE}/orders/${id}`, { waitUntil: "networkidle" });
      if (expect === "PAID") {
        await p.waitForSelector("#conf-title", { timeout: 10000 }).catch(() => {});
        check("confirmation (PAID): number, seats, admission/end, address", (await p.locator("[data-confirmation]").count()) === 1 && (await p.locator("[data-admission]").count()) === 1);
        await shot(p, "11-confirmation-375", true);
      }
      if (expect === "PENDING") await cancel(p, id);
      await ctx.close();
    }
  }

  if (run("ordermap")) {
    // 주문 확인·결제(Step 04)와 확인서의 읽기 전용 좌석 배치도. 결제 완료는 기존 Mock 결제 도구(로컬 전용)로 만든다.
    await resetLimits();
    for (const [w, user, idx] of [[320, "B", 2], [1280, "B", 6]]) {
      const { ctx, p } = await seatsFree(browser, user, sessions, idx, w);
      for (const i of [3, 4, 5]) await avail(p).nth(i).click();
      const id = await hold(p);
      if (!id) throw new Error("ordermap: no order");
      await p.waitForSelector("[data-order-seat-map]", { timeout: 10000 }).catch(() => {});
      const m = await p.evaluate(() => {
        const f = document.querySelector("[data-order-seat-map]");
        const r = f?.getBoundingClientRect();
        return { on: document.querySelectorAll("[data-order-seat-map] [data-on]").length, all: document.querySelectorAll("[data-order-seat-map] [data-seat-key]").length, fits: r ? r.right <= innerWidth + 0.5 : false, pageOverflow: document.documentElement.scrollWidth > innerWidth, text: f?.querySelector('[aria-hidden]')?.textContent?.replace("STAGE", "").trim() ?? "x" };
      });
      check(`ordermap ${w}px: checkout map highlights exactly the 3 held seats of 200`, m.on === 3 && m.all === 200, m);
      check(`ordermap ${w}px: map fits, no seat numbers, no page overflow`, m.fits && m.text === "" && !m.pageOverflow, m);
      await p.locator("[data-order-seat-map]").scrollIntoViewIfNeeded();
      await shot(p, `22-ordermap-checkout-${w}`);
      const r = pay(id, "approve");
      check(`ordermap ${w}px: existing mock harness → PAID`, r?.orderStatus === "PAID", r?.orderStatus);
      await p.goto(`${BASE}/orders`, { waitUntil: "networkidle" });
      await shot(p, `23-paid-list-${w}`, true);
      await p.goto(`${BASE}/orders/${id}`, { waitUntil: "networkidle" });
      await p.waitForSelector("[data-confirmation]", { timeout: 10000 }).catch(() => {});
      const c = await p.evaluate(() => ({ on: document.querySelectorAll("[data-confirmation] [data-order-seat-map] [data-on]").length, overflow: document.documentElement.scrollWidth > innerWidth }));
      check(`ordermap ${w}px: confirmation map highlights 3 seats, no overflow`, c.on === 3 && !c.overflow, c);
      await shot(p, `24-paid-confirmation-${w}`, true);
      await ctx.close();
    }
  }

  if (run("repeat")) {
    await resetLimits();
    // B's first PAID order is on the session the approve case used; book that same session again.
    const paidSession = (await q("select o.show_session_id from orders o where o.status = 'PAID' order by o.updated_at desc limit 1"))[0]?.show_session_id ?? sessions[1];
    const { ctx, p } = await seatsAs(browser, "B", paidSession);
    await avail(p).nth(3).click();
    const id = await hold(p);
    check("repeat booking on a session already PAID by the same person", Boolean(id));
    if (id) await cancel(p, id);
    await ctx.close();
  }

  if (run("wish")) {
    // 2026-12-04 흐름: 회차 → 희망 좌석(점유 아님) → 본인인증 → 복원·재검증 → 좌석 확보(여기서부터 7분).
    await resetLimits();
    for (const w of [320, 1280]) {
      const target = sessions[w === 320 ? 1 : 2];
      const { ctx, p } = await newPage(browser, w);
      await p.goto(`${BASE}/booking/seats?session=${target}`, { waitUntil: "networkidle" });
      await p.waitForSelector("[data-venue-grid]");
      const picks = avail(p);
      const ids = [];
      for (const i of [0, 1, 2]) {
        const b = picks.nth(i * 3);
        ids.push(await b.getAttribute("data-seat"));
        await b.click();
      }
      const before = Number((await q("select count(*)::int n from orders where show_session_id = $1 and status = 'PENDING_PAYMENT'", [target]))[0].n);
      await shot(p, `16-wish-pick-${w}`);
      await p.locator('[data-action="verify-then-hold"]').filter({ visible: true }).first().click();
      await p.waitForURL(/booking\/verify/);
      const after = Number((await q("select count(*)::int n from orders where show_session_id = $1 and status = 'PENDING_PAYMENT'", [target]))[0].n);
      check(`wish ${w}px: no hold/order before identity`, before === after, { before, after });
      // 인증 사이에 다른 고객이 희망 좌석 1석을 확보(경합)
      const other = await seatsAs(browser, "C", target, 1280);
      await other.p.locator(`[data-venue-grid] button[data-seat="${ids[0]}"]`).click();
      const otherOrder = await hold(other.p);
      check(`wish ${w}px: another buyer holds one wished seat`, Boolean(otherOrder));
      await verify(p, "A");
      // B안: 경합이 있으면 자동 확보 대신 좌석 화면으로 돌아온다(희망 좌석 유지).
      await p.waitForURL(/booking\/seats\?session=.*recheck=seat/, { timeout: 20000 });
      await p.waitForSelector("[data-venue-grid]");
      await p.waitForSelector("[data-notice]", { timeout: 5000 }).catch(() => {});
      const selectedNow = await p.locator('[data-venue-grid] button[aria-pressed="true"]').count();
      check(`wish ${w}px: restored only still-available seats`, selectedNow === 2, selectedNow);
      check(`wish ${w}px: lost seat explained`, (await p.locator("[data-notice=error]").count()) >= 1);
      await shot(p, `17-wish-restored-${w}`);
      const id = await hold(p);
      check(`wish ${w}px: hold after identity creates order`, Boolean(id));
      if (id) {
        const [o] = await q("select extract(epoch from (hold_expires_at - created_at))::int s, extract(epoch from (now() - created_at))::int age from orders where id = $1", [id]);
        check(`wish ${w}px: 7-minute hold starts at the hold (not at wish)`, o && o.s === 420 && o.age < 30, o);
        await p.waitForSelector('[role="timer"]', { timeout: 10000 }).catch(() => {});
        await shot(p, `18-wish-order-${w}`);
        await cancel(p, id);
      }
      if (otherOrder) await cancel(other.p, otherOrder);
      await other.ctx.close();
      await ctx.close();
    }
  }

  if (run("autohold")) {
    // B안: 인증 직후 자동 확보 → 바로 주문 확인·결제. 새로고침·중복 복귀에도 주문 1건.
    await resetLimits();
    for (const w of [375, 390]) {
      const target = sessions[w === 375 ? 3 : 4];
      const { ctx, p } = await newPage(browser, w);
      await p.goto(`${BASE}/booking/seats?session=${target}`, { waitUntil: "networkidle" });
      await p.waitForSelector("[data-venue-grid]");
      for (const i of [1, 2]) await avail(p).nth(i * 4).click();
      await p.locator('[data-action="verify-then-hold"]').filter({ visible: true }).first().click();
      await p.waitForURL(/booking\/verify/);
      await verify(p, "C");
      const t0 = Date.now();
      await p.waitForURL(/booking\/order\?orderId=/, { timeout: 20000 }).catch(() => {});
      const id = new URL(p.url()).searchParams.get("orderId");
      check(`autohold ${w}px: identity → order directly (no seat click)`, Boolean(id), `${Date.now() - t0}ms`);
      if (id) {
        const [o] = await q("select extract(epoch from (hold_expires_at - created_at))::int s, (select count(*)::int from order_items where order_id = $1) n from orders where id = $1", [id]);
        check(`autohold ${w}px: 2 seats, 7-minute hold from creation`, o?.n === 2 && o?.s === 420, o);
        await p.waitForSelector('[role="timer"]', { timeout: 10000 }).catch(() => {});
        await shot(p, `19-autohold-order-${w}`);
        // 인증 결과 화면으로 뒤로 가기·새로고침해도 주문이 하나 더 생기지 않는다.
        await p.goBack({ waitUntil: "networkidle" }).catch(() => {});
        await p.waitForTimeout(2500);
        const [c] = await q("select count(*)::int n from orders where show_session_id = $1 and status = 'PENDING' and created_at > now() - interval '2 minutes'", [target]);
        check(`autohold ${w}px: back/refresh creates no second order`, c.n === 1, c);
        await cancel(p, id);
      }
      await ctx.close();
    }
  }

  if (run("resilience")) {
    // 자동 확보 안정화(최종 검수 전): 가격 확인 실패, 응답 유실 후 재시도, 확보 중 새로고침, 중복 인증 복귀.
    await resetLimits();
    const recent = async (sid) => (await q("select count(*)::int n from orders where show_session_id = $1 and status = 'PENDING' and created_at > now() - interval '3 minutes'", [sid]))[0].n;
    const toVerify = async (p, sid) => {
      await p.goto(`${BASE}/booking/seats?session=${sid}`, { waitUntil: "networkidle" });
      await p.waitForSelector("[data-venue-grid]");
      for (const i of [1, 2]) await avail(p).nth(i * 5).click();
      await p.locator('[data-action="verify-then-hold"]').filter({ visible: true }).first().click();
      await p.waitForURL(/booking\/verify/);
    };
    const orderId = async (p) => { await p.waitForURL(/booking\/order\?orderId=/, { timeout: 20000 }).catch(() => {}); return new URL(p.url()).searchParams.get("orderId"); };

    // 1) 가격 확인 API 실패 → 주문 없음, 오류 안내 → 다시 시도 → 2) 주문 생성 응답 유실 → 다시 시도 → 같은 주문
    {
      const sid = sessions[3];
      const { ctx, p } = await newPage(browser, 375);
      await toVerify(p, sid);
      let seatFail = true, dropOrder = true;
      await p.route(`**/api/v1/sessions/${sid}/seats`, async (r) => { if (seatFail && r.request().method() === "GET" && /identity\/complete/.test(p.url())) { seatFail = false; return r.fulfill({ status: 503, body: "{}" }); } return r.continue(); });
      await verify(p, "C");
      await p.waitForSelector('[data-action="retry-hold"]', { timeout: 15000 }).catch(() => {});
      check("resilience: price-check failure → no order, retry offered", (await recent(sid)) === 0 && (await p.locator('[data-action="retry-hold"]').count()) === 1);
      await shot(p, "21-resilience-pricecheck-375");
      await p.route("**/api/v1/orders", async (r) => { if (dropOrder && r.request().method() === "POST") { dropOrder = false; await r.fetch(); return r.abort("connectionreset"); } return r.continue(); });
      await p.locator('[data-action="retry-hold"]').click();
      await p.waitForSelector('[data-action="retry-hold"]', { timeout: 15000 }).catch(() => {});
      check("resilience: order response lost → order exists server-side, retry offered (not 'seat taken')", (await recent(sid)) === 1 && !/recheck=/.test(p.url()), p.url().replace(/vid=.*/, "vid=…"));
      await p.locator('[data-action="retry-hold"]').click();
      const id = await orderId(p);
      check("resilience: retry after lost response → same order, still 1", Boolean(id) && (await recent(sid)) === 1);
      if (id) await cancel(p, id);
      await ctx.close();
    }

    // 3) 확보 중 새로고침 → 주문 1건
    {
      const sid = sessions[4];
      const { ctx, p } = await newPage(browser, 390);
      await toVerify(p, sid);
      await p.route("**/api/v1/orders", async (r) => { if (r.request().method() === "POST") { const res = await r.fetch(); await new Promise((z) => setTimeout(z, 1500)); return r.fulfill({ response: res }).catch(() => {}); } return r.continue(); });
      await verify(p, "C");
      await p.waitForSelector('[data-auto-hold="holding"], [data-auto-hold]', { timeout: 10000 }).catch(() => {});
      await p.waitForTimeout(500);
      await p.reload({ waitUntil: "domcontentloaded" });
      const id = await orderId(p);
      check("resilience: refresh during auto-hold → order page, 1 order", Boolean(id) && (await recent(sid)) === 1, await recent(sid));
      if (id) await cancel(p, id);
      await ctx.close();
    }

    // 4) 중복 인증 복귀(같은 결과 URL을 두 탭에서 동시에) → 주문 1건
    {
      const sid = sessions[3];
      const { ctx, p } = await newPage(browser, 1280);
      await toVerify(p, sid);
      await verify(p, "C");
      const url = p.url();
      // window.open은 sessionStorage(희망 좌석·키)를 복사한다 → 같은 희망 좌석으로 두 번 복귀하는 상황.
      const [p2] = await Promise.all([ctx.waitForEvent("page"), p.evaluate((u) => window.open(u, "_blank"), url)]);
      const [a, b] = await Promise.all([orderId(p), orderId(p2)]);
      const n = await recent(sid);
      check("resilience: duplicate identity return (2 tabs) → 1 order", n === 1 && (!a || !b || a === b), { n, same: a === b });
      if (a || b) await cancel(p, a || b);
      await ctx.close();
    }
  }

  if (run("gone")) {
    // P0: Mock 인증 버튼 연속 클릭(같은 버튼·다른 버튼) → 410 흰 화면 없이 인증 결과 화면.
    await resetLimits();
    for (const mode of ["same", "other"]) {
      const { ctx, p } = await newPage(browser, 375);
      await p.addInitScript(([k, id]) => { try { sessionStorage.setItem(k, id); } catch {} }, [SEL_KEY, sessions[0]]);
      await p.goto(`${BASE}/booking/verify`, { waitUntil: "networkidle" });
      await p.locator('[data-action="start-verify"]').filter({ visible: true }).first().click();
      await p.waitForURL(/identity\/mock/);
      await p.waitForLoadState("networkidle");
      const txn = new URL(p.url()).searchParams.get("txn");
      await p.route("**/api/v1/mock/identity/complete", async (r) => { const res = await r.fetch({ maxRedirects: 0 }); await new Promise((z) => setTimeout(z, 1200)); await r.fulfill({ response: res }); });
      await p.evaluate((mode) => { const b = [...document.querySelectorAll('button[name="outcome"]')]; b[0].click(); setTimeout(() => (mode === "same" ? b[0] : b[1]).click(), 200); setTimeout(() => (mode === "same" ? b[0] : b[2]).click(), 400); }, mode);
      await p.waitForURL(/identity\/complete/, { timeout: 20000 }).catch(() => {});
      await p.waitForLoadState("networkidle");
      const body = await p.locator("body").innerText();
      check(`gone ${mode}: no plain 410, result screen`, /identity\/complete/.test(p.url()) && !/^\s*Gone\s*$/.test(body), p.url().replace(/vid=.*/, "vid=…"));
      await shot(p, `20-gone-${mode}-375`);
      // 같은 거래로 다시 보내도(서버 복구 경로) 텍스트 오류가 아니라 결과 화면으로 간다.
      const r = await p.evaluate(async (txn) => { const f = new URLSearchParams({ txn, outcome: "success:B" }); const x = await fetch("/api/v1/mock/identity/complete", { method: "POST", body: f, redirect: "manual" }); return x.type === "opaqueredirect" || x.status === 303 ? "redirect" : String(x.status); }, txn);
      check(`gone ${mode}: late duplicate → redirect (not 410)`, r === "redirect", r);
      // 뒤로 가기로 Mock 화면에 돌아오면 복구 안내
      await p.goto(`${BASE}/identity/mock?txn=${txn}`, { waitUntil: "networkidle" });
      check(`gone ${mode}: revisit used mock page → recovery panel`, (await p.locator('[data-mock-identity="used"]').count()) === 1);
      await ctx.close();
    }
  }

  if (run("lookup")) {
    await resetLimits();
    for (const w of [375, 1280]) {
      const { ctx, p } = await newPage(browser, w);
      await p.goto(`${BASE}/orders`, { waitUntil: "networkidle" });
      await verify(p, "B");
      await p.goto(`${BASE}/orders`, { waitUntil: "networkidle" });
      check(`lookup ${w}px: list rows`, (await p.locator("[data-order-row]").count()) > 0);
      await shot(p, `12-lookup-list-${w}`, true);
      const paid = p.locator('[data-order-row="PAID"]').first();
      if (await paid.count()) {
        await paid.click();
        await p.waitForURL(/\/orders\/[0-9a-f-]{36}/);
        await p.waitForSelector("#conf-title", { timeout: 10000 }).catch(() => {});
        check(`lookup ${w}px: confirmation opens`, (await p.locator("[data-confirmation]").count()) === 1);
      }
      const foreign = (await q("select id from orders where status = 'PAYMENT_CONFIRMING' order by created_at desc limit 1"))[0]?.id;
      if (foreign) {
        await p.goto(`${BASE}/orders/${foreign}`, { waitUntil: "networkidle" });
        check(`lookup ${w}px: another person's order is hidden`, (await p.locator('[data-detail-unavailable="not-found"]').count()) === 1);
      }
      await ctx.close();
    }
  }

  if (run("states")) {
    await resetLimits();
    // Q-030/032/033: server-computed session states on the seat page; restored afterwards.
    const target = sessions[3];
    const { ctx, p } = await seatsAs(browser, "A", target);
    for (const status of ["PAUSED", "CLOSED", "CANCELED"]) {
      await q("update show_sessions set sales_status = $2 where id = $1", [target, status]);
      await p.goto(`${BASE}/booking/seats?session=${target}`, { waitUntil: "networkidle" });
      const shown = await p.locator("[data-session-status]").getAttribute("data-session-status").catch(() => null);
      check(`session ${status}: specific not-sellable screen`, shown === status, shown);
      await shot(p, `13-state-${status.toLowerCase()}-375`);
    }
    await q("update show_sessions set sales_status = 'ON_SALE' where id = $1", [target]);
    await p.goto(`${BASE}/booking/seats?session=${target}`, { waitUntil: "networkidle" });
    // live change while on the page → selection stops
    await q("update show_sessions set sales_status = 'PAUSED' where id = $1", [target]);
    await p.waitForSelector('[data-action="hold"][disabled]', { timeout: 9000 }).catch(() => {});
    check("session paused while selecting: refresh blocks selection", (await p.locator("[role=alert]").filter({ hasText: "예매할 수 없습니다" }).count()) >= 1);
    await shot(p, "14-state-paused-live-375");
    await q("update show_sessions set sales_status = 'ON_SALE' where id = $1", [target]);
    // identity expired / missing
    await ctx.clearCookies();
    await p.goto(`${BASE}/booking/seats?session=${target}`, { waitUntil: "networkidle" });
    check("identity missing/expired → wish mode (verify before hold)", (await p.locator('[data-action="verify-then-hold"]').count()) >= 1);
    await shot(p, "15-identity-required-375");
    await ctx.close();
  }
} finally {
  await browser.close();
  await db.end();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed${failed.length ? `; FAILED: ${failed.map((f) => f.name).join(" | ")}` : ""}`);
process.exit(failed.length ? 1 : 0);
