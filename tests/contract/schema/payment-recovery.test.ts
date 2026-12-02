/**
 * RC-01~RC-16 (Step 6 unit 6) — UNKNOWN recovery worker against a REAL PostgreSQL 16 with the Mock PaymentProvider:
 * Tx3 sweep, claim / lease / fencing, re-query → sale / proven failure / reschedule, concurrent workers, worker vs
 * return route, crash windows, settlement failure and re-recovery, no duplicate tickets / outbox, job auth.
 */
import { paymentStartRateLimit } from "./helpers/fixtures";
import { randomBytes, randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { PrismaClient } from "../../../src/generated/prisma/client";
import { runExpiryBatch } from "../../../src/server/booking/expiry-job";
import { idempotencyKeyHash } from "../../../src/server/booking/idempotency";
import { loadDbPoolConfig } from "../../../src/server/config/db-pool-config";
import { buildPgPoolConfig } from "../../../src/server/db/pg-adapter";
import { sha256Hex } from "../../../src/server/lib/crypto/hmac";
import { confirmIdempotencyKey, processSuccessReturn } from "../../../src/server/payments/confirm-flow";
import { MockPaymentProvider } from "../../../src/server/payments/providers/mock";
import type { PaymentProvider, ProviderLookupResult } from "../../../src/server/payments/providers/types";
import { runPaymentRecovery,runTargetedPaymentRecovery, type RecoveryDeps } from "../../../src/server/payments/recovery";
import type { RecoveryConfig } from "../../../src/server/payments/recovery-config";
import { handleRecoverPaymentsJob } from "../../../src/server/payments/recovery-route";
import { startPayment } from "../../../src/server/payments/start-payment";
import type { ApprovalPolicy } from "../../../src/server/payments/state-machine";
import { enterConfirm } from "../../../src/server/payments/tx1";
import { applyApproval } from "../../../src/server/payments/tx2-sale";
import { bookingFixtures, type BookingPerson, type BookingWorld } from "./helpers/booking";
import { cloneTestDb, destroyTestDb, resolveTestServer, type TestDb } from "./helpers/pg";

const server = resolveTestServer();
let db: TestDb;
let prisma: PrismaClient;
let fx: ReturnType<typeof bookingFixtures>;
beforeAll(async () => {
  db = await cloneTestDb(server, inject("templateDb"));
  prisma = new PrismaClient({ adapter: new PrismaPg(buildPgPoolConfig(db.url, "DATABASE_URL", { ...loadDbPoolConfig({}, "test"), poolMax: 20 })) });
  fx = bookingFixtures(db, () => prisma);
});
afterAll(async () => {
  await prisma.$disconnect();
  await destroyTestDb(db);
});
afterEach(() => vi.restoreAllMocks());
const quiet = () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
};
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const POLICY: ApprovalPolicy = { allowList: { card: true, cardCompanies: ["SHINHAN"], easyPayProviders: ["TOSSPAY", "NAVERPAY"] }, expectedMerchantIds: ["mock_mid"] };
const MOCK = new MockPaymentProvider("test", { now: async () => new Date() });
const CFG: RecoveryConfig = { scheduleSec: [0, 600, 1200], leaseSec: 30, batchSize: 100, prolongedAfterSec: 60 };
const rdeps = (o: Partial<RecoveryDeps> = {}): RecoveryDeps => ({ tx: fx.txDeps(), provider: MOCK, policy: POLICY, config: CFG, ...o });
const run = (o: Partial<RecoveryDeps> = {}) => runPaymentRecovery(rdeps(o));

interface C {
  w: BookingWorld;
  p: BookingPerson;
  orderId: string;
  paymentId: string;
  ref: string;
  key: string;
  total: bigint;
}
/** A real order and attempt, the buyer finished the window, Tx1 committed (CONFIRMING). */
async function confirming(seats = 2): Promise<C> {
  const w = await fx.world();
  const p = await fx.person();
  const r = await fx.createFor(p, w, w.seats.slice(0, seats));
  const orderId = r.body.orderId as string;
  const st = await startPayment(
    { tx: fx.txDeps(), provider: "mock", clientKey: null, variantKey: null, rateLimit: paymentStartRateLimit, methods: { enabled: ["CARD"], cardCompanies: ["SHINHAN"] }, appOrigin: "http://localhost:3000" },
    { orderId, sessionTokenHash: sha256Hex(p.token), bindingHash: sha256Hex(p.binding), idempotencyKeyHash: idempotencyKeyHash(randomUUID()), method: { methodType: "CARD" } },
  );
  const key = `pk_${randomUUID().replace(/-/g, "")}`;
  const total = BigInt(r.body.totalAmount as number);
  await MOCK.control.authorize({ providerPaymentId: key, merchantPaymentRef: st.body.checkout.orderId, amount: total, method: { methodType: "CARD", methodRaw: "카드", cardCompany: "SHINHAN" } });
  const t1 = await enterConfirm(fx.txDeps(), { provider: "MOCK", merchantPaymentRef: st.body.checkout.orderId, providerPaymentId: key, amount: total });
  if (t1.kind !== "confirming") throw new Error("setup: tx1");
  return { w, p, orderId, paymentId: st.body.paymentId, ref: st.body.checkout.orderId, key, total };
}
/** …and its 3-minute protection is over, then Tx3 (via a run) made it UNKNOWN. */
async function unknown(o: { pg?: "approved" | "aborted" | "none"; seats?: number } = {}): Promise<C> {
  const c = await confirming(o.seats);
  if (o.pg === "approved") {
    MOCK.control.queueConfirm({ kind: "lost_response" });
    await MOCK.confirm({ providerPaymentId: c.key, merchantPaymentRef: c.ref, amount: c.total, idempotencyKey: confirmIdempotencyKey(c.paymentId) });
  }
  if (o.pg === "aborted") {
    MOCK.control.queueConfirm({ kind: "decline", code: "REJECT_CARD_PAYMENT" });
    await MOCK.confirm({ providerPaymentId: c.key, merchantPaymentRef: c.ref, amount: c.total, idempotencyKey: confirmIdempotencyKey(c.paymentId) });
  }
  await fx.q(`UPDATE orders SET confirm_protected_until = now() - interval '1 second' WHERE id = $1`, [c.orderId]);
  await run({ provider: null });
  return c;
}
/** Make this payment due now (as if its scheduled delay or a lease had passed). */
const due = (c: C) => fx.q(`UPDATE payments SET next_requery_at = now() - interval '1 second' WHERE id = $1`, [c.paymentId]);

async function st(c: C) {
  const [o] = await fx.q(
    `SELECT o.status, o.hold_expires_at,
            p.status AS pay, p.role, p.requery_count, p.next_requery_at, p.last_verified_at, p.unknown_since, p.failure_code,
            (SELECT counted_seats FROM purchase_quotas q WHERE q.identity_subject_id = o.identity_subject_id AND q.show_session_id = o.show_session_id) AS counted,
            (SELECT array_agg(h.status ORDER BY h.id) FROM seat_holds h WHERE h.order_id = o.id) AS holds,
            (SELECT array_agg(s.status ORDER BY s.id) FROM session_seats s JOIN order_items i ON i.session_seat_id = s.id WHERE i.order_id = o.id) AS seats,
            (SELECT count(*)::int FROM tickets t JOIN order_items i ON i.id = t.order_item_id WHERE i.order_id = o.id) AS tickets,
            (SELECT count(*)::int FROM outbox_events e WHERE e.aggregate_id = o.id AND e.event_type = 'ORDER_PAID') AS paid_events
       FROM orders o JOIN payments p ON p.order_id = o.id AND p.id = $2 WHERE o.id = $1`,
    [c.orderId, c.paymentId],
  );
  return o;
}
async function withFailingInsert<T>(table: string, body: () => Promise<T>): Promise<T> {
  const fn = `rc_fail_${randomUUID().replace(/-/g, "")}`;
  await fx.q(`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected failure'; END; $$`);
  await fx.q(`CREATE TRIGGER ${fn} BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION ${fn}()`);
  try {
    return await body();
  } finally {
    await fx.q(`DROP TRIGGER ${fn} ON ${table}`);
    await fx.q(`DROP FUNCTION ${fn}()`);
  }
}
/** A provider whose lookups wait until the test answers them (claims stay open meanwhile). */
function gatedProvider() {
  const waiting: { key: string; answer: (r: ProviderLookupResult | "real") => void }[] = [];
  const p: PaymentProvider = {
    name: "MOCK",
    confirm: (i) => MOCK.confirm(i),
    getPaymentByKey: (i) =>
      new Promise<ProviderLookupResult>((resolve) => waiting.push({ key: i.providerPaymentId, answer: (r) => (r === "real" ? MOCK.getPaymentByKey(i).then(resolve) : resolve(r)) })),
  };
  return { p, waiting };
}
const until = async (f: () => boolean) => {
  for (let i = 0; i < 300 && !f(); i++) await new Promise((r) => setTimeout(r, 10));
};

describe("Tx3 sweep and claim", () => {
  it("RC-01 CONFIRMING past protection → UNKNOWN (holds stay CONFIRMING); inside protection untouched", async () => {
    const a = await confirming();
    const b = await confirming();
    await fx.q(`UPDATE orders SET confirm_protected_until = now() - interval '1 second' WHERE id = $1`, [a.orderId]);
    const s = await run({ provider: null });
    expect(s.tx3.unknown).toBeGreaterThanOrEqual(1);
    expect(await st(a)).toMatchObject({ status: "PAYMENT_UNKNOWN", pay: "UNKNOWN", holds: ["CONFIRMING", "CONFIRMING"], next_requery_at: null });
    expect(await st(b)).toMatchObject({ status: "PAYMENT_CONFIRMING", pay: "CONFIRMING" });
    expect(s.providerAvailable).toBe(false);
  });
});

describe("re-query outcomes", () => {
  it("RC-02 PG approved (response was lost) → sale: PAID, n tickets, ORDER_PAID once; a second run does nothing more", async () => {
    const c = await unknown({ pg: "approved" });
    await run();
    expect(await st(c)).toMatchObject({ status: "PAID", pay: "SUCCEEDED", role: "PRIMARY", tickets: 2, paid_events: 1, holds: ["CONVERTED", "CONVERTED"] });
    await due(c).catch(() => null);
    await run();
    expect(await st(c)).toMatchObject({ status: "PAID", tickets: 2, paid_events: 1 });
  });

  it("RC-03 PG reports ABORTED with hold time left → FAILED, order PENDING, holds ACTIVE, deadline unchanged", async () => {
    const c = await unknown({ pg: "aborted" });
    const hold = (await st(c)).hold_expires_at;
    await run();
    expect(await st(c)).toMatchObject({ status: "PENDING", pay: "FAILED", failure_code: "REPORTED_ABORTED", holds: ["ACTIVE", "ACTIVE"], tickets: 0, counted: 2 });
    expect((await st(c)).hold_expires_at).toEqual(hold);
  });

  it("RC-04 PG reports EXPIRED after the hold deadline → FAILED, then Step 5 expiry: EXPIRED, holds EXPIRED, quota released", async () => {
    const c = await unknown({ pg: "none" });
    MOCK.control.ledger.get(c.key)!.authenticatedAt = new Date(Date.now() - 11 * 60_000); // Toss-like 10-minute expiry
    await fx.q(`UPDATE orders SET hold_expires_at = now() - interval '1 second' WHERE id = $1`, [c.orderId]);
    await due(c);
    await run();
    expect(await st(c)).toMatchObject({ status: "EXPIRED", pay: "FAILED", failure_code: "REPORTED_EXPIRED", holds: ["EXPIRED", "EXPIRED"], seats: ["AVAILABLE", "AVAILABLE"], counted: 0 });
  });

  it.each([
    ["AUTH_ONLY (never approved, not yet expired)", null, "reported_auth_only"],
    ["NOT_FOUND", { kind: "not_found" as const }, "not_found"],
    ["lookup timeout", { kind: "timeout" as const }, "indeterminate_timeout"],
    ["5xx", { kind: "server_error" as const }, "indeterminate_server_error"],
    ["unreadable", { kind: "unreadable" as const }, "unreadable"],
  ])("RC-05 %s → nothing about the payment changes; rescheduled by the schedule; seats kept even past the deadline", async (_n, fault, reason) => {
    quiet();
    const c = await unknown({ pg: "none" });
    if (fault) MOCK.control.queueLookup(fault);
    await fx.q(`UPDATE orders SET hold_expires_at = now() - interval '1 second' WHERE id = $1`, [c.orderId]);
    const s = await run();
    expect(s.reasons[reason]).toBeGreaterThanOrEqual(1);
    const a = await st(c);
    expect(a).toMatchObject({ status: "PAYMENT_UNKNOWN", pay: "UNKNOWN", requery_count: 1, holds: ["CONFIRMING", "CONFIRMING"], tickets: 0 });
    expect(a.last_verified_at).not.toBeNull();
    const delay = (new Date(a.next_requery_at).getTime() - new Date(a.unknown_since).getTime()) / 1000;
    expect(delay).toBeGreaterThan(599);
    expect(delay).toBeLessThan(601);
    await runExpiryBatch(fx.txDeps());
    expect((await st(c)).holds).toEqual(["CONFIRMING", "CONFIRMING"]);
    const again = await startPayment(
      { tx: fx.txDeps(), provider: "mock", clientKey: null, variantKey: null, rateLimit: paymentStartRateLimit, methods: { enabled: ["CARD"], cardCompanies: ["SHINHAN"] }, appOrigin: "http://localhost:3000" },
      { orderId: c.orderId, sessionTokenHash: sha256Hex(c.p.token), bindingHash: sha256Hex(c.p.binding), idempotencyKeyHash: idempotencyKeyHash(randomUUID()), method: { methodType: "CARD" } },
    ).catch((e) => e);
    expect(again.code).toBe("PAYMENT_IN_PROGRESS");
  });

  it("RC-06 repeated silence follows the schedule and repeats its last interval forever — never fails, never releases", async () => {
    quiet();
    const c = await unknown({ pg: "none" });
    const offsets: number[] = [];
    for (let i = 0; i < 5; i++) {
      await due(c);
      await run();
      const a = await st(c);
      offsets.push(Math.round((new Date(a.next_requery_at).getTime() - new Date(a.unknown_since).getTime()) / 1000));
    }
    expect(offsets).toEqual([600, 1800, 3000, 4200, 5400]);
    expect(await st(c)).toMatchObject({ pay: "UNKNOWN", status: "PAYMENT_UNKNOWN", requery_count: 5, holds: ["CONFIRMING", "CONFIRMING"] });
  });

  it("RC-07 REVIEW_REQUIRED order whose UNKNOWN payment turns out approved → EXCESS (REVIEW_IN_FLIGHT), no ticket", async () => {
    const c = await unknown({ pg: "approved" });
    await fx.q(`UPDATE orders SET status = 'REVIEW_REQUIRED', updated_at = now() WHERE id = $1`, [c.orderId]);
    expect((await st(c)).status).toBe("REVIEW_REQUIRED");
    await run();
    expect(await st(c)).toMatchObject({ status: "REVIEW_REQUIRED", pay: "SUCCEEDED", role: "EXCESS", tickets: 0 });
  });
});

describe("concurrency, leases and crash windows", () => {
  it("RC-08 3 workers at once (separate connections): every due payment is looked up once, one sale per order", async () => {
    const cs = await Promise.all([unknown({ pg: "approved" }), unknown({ pg: "approved" }), unknown({ pg: "approved" })]);
    const spy = vi.spyOn(MOCK, "getPaymentByKey");
    const rs = await Promise.all([run(), run(), run()]);
    const keys = spy.mock.calls.map((c) => c[0].providerPaymentId);
    for (const c of cs) {
      expect(keys.filter((k) => k === c.key)).toHaveLength(1);
      expect(await st(c)).toMatchObject({ status: "PAID", tickets: 2, paid_events: 1 });
    }
    expect(rs.reduce((n, r) => n + r.results.approved, 0)).toBeGreaterThanOrEqual(3);
  });

  it("RC-09 worker and a late success return at the same time: one sale, one set of tickets", async () => {
    quiet();
    const c = await unknown({ pg: "approved" });
    const lookup = vi.spyOn(MOCK, "getPaymentByKey");
    const confirm = vi.spyOn(MOCK, "confirm");
    const [summary, returned] = await Promise.all([run(), processSuccessReturn({ tx: fx.txDeps(), provider: MOCK, policy: POLICY }, { provider: "MOCK", merchantPaymentRef: c.ref, providerPaymentId: c.key, amount: c.total })]);
    expect(returned.kind).toBe("refused");
    expect(confirm).not.toHaveBeenCalled();
    expect(summary.results.error).toBe(0);
    const first = await st(c);
    if (first.status === "PAYMENT_UNKNOWN") {
      // Tx1 may hold the payment row while the worker claims with SKIP LOCKED. A skipped row is
      // still immediately due; do not reset its schedule, expire its hold, or accept a failed settlement.
      expect(first).toMatchObject({ pay: "UNKNOWN", requery_count: 0, next_requery_at: null, tickets: 0, paid_events: 0, holds: ["CONFIRMING", "CONFIRMING"], counted: 2 });
      expect(lookup.mock.calls.filter(([i]) => i.providerPaymentId === c.key)).toHaveLength(0);
      expect((await run()).results.error).toBe(0);
    }
    expect(await st(c)).toMatchObject({ status: "PAID", pay: "SUCCEEDED", role: "PRIMARY", tickets: 2, paid_events: 1, holds: ["CONVERTED", "CONVERTED"], counted: 2 });
    expect(lookup.mock.calls.filter(([i]) => i.providerPaymentId === c.key)).toHaveLength(1);
    await run();
    expect(await st(c)).toMatchObject({ status: "PAID", tickets: 2, paid_events: 1 });
  });

  it("RC-09b late return holds Tx1 locks at claim time: skip, keep seats, recover on the next run", async () => {
    const c = await unknown({ pg: "approved" });
    const lookup = vi.spyOn(MOCK, "getPaymentByKey");
    const confirm = vi.spyOn(MOCK, "confirm");
    const tx = fx.txDeps();
    let locked = false;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const lateTx: typeof tx = {
      ...tx,
      // Pause the actual first return transaction after its body, before COMMIT releases its row locks.
      startTx: (fn, options) => tx.startTx(async (client) => {
        const result = await fn(client);
        if (!locked) {
          locked = true;
          await gate;
        }
        return result;
      }, options),
    };
    const late = processSuccessReturn({ tx: lateTx, provider: MOCK, policy: POLICY }, { provider: "MOCK", merchantPaymentRef: c.ref, providerPaymentId: c.key, amount: c.total });
    try {
      await until(() => locked);
      expect(locked).toBe(true);
      expect((await run()).results.error).toBe(0);
      expect(lookup.mock.calls.filter(([i]) => i.providerPaymentId === c.key)).toHaveLength(0);
      expect(await st(c)).toMatchObject({ status: "PAYMENT_UNKNOWN", pay: "UNKNOWN", requery_count: 0, next_requery_at: null, tickets: 0, paid_events: 0, holds: ["CONFIRMING", "CONFIRMING"], counted: 2 });
    } finally {
      release();
      await late;
    }
    expect((await late).kind).toBe("refused");
    expect(confirm).not.toHaveBeenCalled();
    expect((await run()).results.error).toBe(0);
    expect(await st(c)).toMatchObject({ status: "PAID", pay: "SUCCEEDED", role: "PRIMARY", tickets: 2, paid_events: 1, holds: ["CONVERTED", "CONVERTED"], counted: 2 });
    await run();
    expect(await st(c)).toMatchObject({ status: "PAID", tickets: 2, paid_events: 1 });
    expect(lookup.mock.calls.filter(([i]) => i.providerPaymentId === c.key)).toHaveLength(1);
  });

  it("RC-10 worker and a direct approval (e.g. a future webhook path) racing: no duplicate ticket / outbox", async () => {
    const c = await unknown({ pg: "approved" });
    const lookup = await MOCK.getPaymentByKey({ providerPaymentId: c.key });
    if (lookup.kind !== "APPROVED") throw new Error("setup");
    await Promise.all([run(), applyApproval(fx.txDeps(), { provider: "MOCK", approved: lookup.payment, source: "WEBHOOK" }, POLICY), run()]);
    expect(await st(c)).toMatchObject({ status: "PAID", tickets: 2, paid_events: 1 });
  });

  it("RC-11 no DB lock is held while the PG lookup runs", async () => {
    const c = await unknown({ pg: "approved" });
    const g = gatedProvider();
    const r = run({ provider: g.p });
    await until(() => g.waiting.some((w) => w.key === c.key));
    const probe = await db.pool.connect();
    try {
      await probe.query("BEGIN");
      await probe.query(`SELECT 1 FROM purchase_quotas WHERE identity_subject_id = $1 AND show_session_id = $2 FOR UPDATE NOWAIT`, [c.p.subjectId, c.w.sessionId]);
      await probe.query(`SELECT 1 FROM orders WHERE id = $1 FOR UPDATE NOWAIT`, [c.orderId]);
      await probe.query(`SELECT 1 FROM payments WHERE id = $1 FOR UPDATE NOWAIT`, [c.paymentId]);
    } finally {
      await probe.query("ROLLBACK");
      probe.release();
    }
    for (const w of g.waiting) w.answer("real");
    await r;
    expect((await st(c)).status).toBe("PAID");
  });

  it("RC-12 crashed worker: its claim blocks others until the lease ends, then another worker recovers; the stale worker's late answer cannot reschedule", async () => {
    quiet();
    const c = await unknown({ pg: "approved" });
    const g = gatedProvider();
    const stale = run({ provider: g.p }); // "crashes": its lookup never comes back while we test
    await until(() => g.waiting.some((w) => w.key === c.key));
    const claimed = await st(c);
    expect(new Date(claimed.next_requery_at).getTime()).toBeGreaterThan(Date.now());
    const spy = vi.spyOn(MOCK, "getPaymentByKey");
    await run();
    expect(spy.mock.calls.some((x) => x[0].providerPaymentId === c.key)).toBe(false); // lease respected
    await due(c); // lease over
    await run();
    expect(await st(c)).toMatchObject({ status: "PAID", tickets: 2 });
    // the stale worker wakes up with a stale "not sure" answer: it must not touch the newer state
    for (const w of g.waiting) w.answer({ kind: "INDETERMINATE", reason: "timeout" });
    const s = await stale;
    expect(s.results.lost_claim).toBeGreaterThanOrEqual(1);
    expect(await st(c)).toMatchObject({ status: "PAID", tickets: 2, paid_events: 1 });
  });

  it("RC-13 a stale claim whose payment is still UNKNOWN: the newer claim's schedule survives the stale answer (fencing)", async () => {
    quiet();
    const c = await unknown({ pg: "none" });
    const g = gatedProvider();
    const stale = run({ provider: g.p });
    await until(() => g.waiting.some((w) => w.key === c.key));
    await due(c);
    await run(); // newer claim → AUTH_ONLY → rescheduled +600 s
    const fresh = await st(c);
    for (const w of g.waiting) w.answer({ kind: "INDETERMINATE", reason: "timeout" });
    expect((await stale).results.lost_claim).toBeGreaterThanOrEqual(1);
    const after = await st(c);
    expect(after.next_requery_at).toEqual(fresh.next_requery_at);
    expect(after.requery_count).toBe(fresh.requery_count);
  });

  it("RC-14 PG approved, settlement failed (ticket insert): nothing partial; after the lease a later run sells once", async () => {
    quiet();
    const c = await unknown({ pg: "approved" });
    const s = await withFailingInsert("tickets", () => run());
    expect(s.results.error).toBeGreaterThanOrEqual(1);
    expect(await st(c)).toMatchObject({ status: "PAYMENT_UNKNOWN", pay: "UNKNOWN", tickets: 0, paid_events: 0, holds: ["CONFIRMING", "CONFIRMING"] });
    await due(c);
    await run();
    expect(await st(c)).toMatchObject({ status: "PAID", tickets: 2, paid_events: 1 });
  });

  it("RC-15 process stopped right after Tx1 (confirm never sent): protection ends → UNKNOWN; lookups say AUTH_ONLY → kept, then EXPIRED → proven failure", async () => {
    quiet();
    const c = await unknown({ pg: "none" });
    await due(c);
    await run();
    expect(await st(c)).toMatchObject({ pay: "UNKNOWN", holds: ["CONFIRMING", "CONFIRMING"] });
    MOCK.control.ledger.get(c.key)!.authenticatedAt = new Date(Date.now() - 11 * 60_000);
    await due(c);
    await run();
    expect(await st(c)).toMatchObject({ pay: "FAILED", status: "PENDING", holds: ["ACTIVE", "ACTIVE"] });
  });
});

describe("claim scope", () => {
  it("RC-17 a payment row locked by another transaction is skipped, not waited for (the run finishes; it is recovered later)", async () => {
    quiet();
    const busy = await unknown({ pg: "approved" });
    const holder = await db.pool.connect();
    try {
      await holder.query("BEGIN");
      await holder.query(`SELECT 1 FROM payments WHERE id = $1 FOR UPDATE`, [busy.paymentId]);
      const t0 = Date.now();
      await run({ tx: fx.txDeps({ lockTimeoutMs: 20_000, statementTimeoutMs: 25_000 }) });
      expect(Date.now() - t0).toBeLessThan(5000);
      expect((await st(busy)).pay).toBe("UNKNOWN");
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
    await run();
    expect((await st(busy)).status).toBe("PAID");
  });

  it("RC-18 a worker only claims payments of its own provider", async () => {
    quiet();
    const c = await unknown({ pg: "none" });
    await fx.q(`UPDATE payments SET provider = 'TOSS' WHERE id = $1`, [c.paymentId]);
    const spy = vi.spyOn(MOCK, "getPaymentByKey");
    await run();
    expect(spy.mock.calls.some((x) => x[0].providerPaymentId === c.key)).toBe(false);
    expect((await st(c)).requery_count).toBe(0);
  });
});

describe("divergent answers after a lease expiry (settlement safety beyond the reschedule fence)", () => {
  const approvedOf = async (c: C) => {
    const r = await MOCK.getPaymentByKey({ providerPaymentId: c.key });
    if (r.kind !== "APPROVED") throw new Error("setup");
    return r;
  };
  it("RC-19 new worker sells; the stale worker then reports ABORTED → the failure transaction refuses (NOT_CONFIRM_STARTED), sale intact", async () => {
    quiet();
    const c = await unknown({ pg: "approved" });
    const g = gatedProvider();
    const stale = run({ provider: g.p });
    await until(() => g.waiting.some((w) => w.key === c.key));
    await due(c);
    await run();
    expect(await st(c)).toMatchObject({ status: "PAID", tickets: 2 });
    for (const w of g.waiting) w.answer({ kind: "REPORTED", state: "ABORTED", providerPaymentId: w.key, merchantPaymentRef: c.ref });
    const s = await stale;
    expect(s.reasons["failure_refused_not_confirm_started"]).toBeGreaterThanOrEqual(1);
    expect(await st(c)).toMatchObject({ status: "PAID", pay: "SUCCEEDED", role: "PRIMARY", tickets: 2, paid_events: 1 });
  });

  it("RC-20 new worker records a proven failure; the stale worker then reports APPROVED → late-approval policy (EXCESS + REVIEW_REQUIRED), never a sale on released seats", async () => {
    quiet();
    const c = await unknown({ pg: "approved" });
    const approved = await approvedOf(c);
    const g = gatedProvider();
    const stale = run({ provider: g.p });
    await until(() => g.waiting.some((w) => w.key === c.key));
    await due(c);
    const g2 = gatedProvider();
    const fresh = run({ provider: g2.p });
    await until(() => g2.waiting.some((w) => w.key === c.key));
    for (const w of g2.waiting) w.answer(w.key === c.key ? { kind: "REPORTED", state: "ABORTED", providerPaymentId: w.key, merchantPaymentRef: c.ref } : "real");
    await fresh;
    expect(await st(c)).toMatchObject({ status: "PENDING", pay: "FAILED" });
    for (const w of g.waiting) w.answer(w.key === c.key ? approved : "real");
    await stale;
    expect(await st(c)).toMatchObject({ status: "REVIEW_REQUIRED", pay: "SUCCEEDED", role: "EXCESS", tickets: 0, paid_events: 0 });
  });
});

describe("job route and diagnostics", () => {
  it("RC-16 Bearer CRON_SECRET: 503 without a secret, 401 wrong token, 200 summary (counts only); prolonged UNKNOWN is counted, not changed", async () => {
    quiet();
    const c = await unknown({ pg: "none" });
    await fx.q(`UPDATE payments SET unknown_since = now() - interval '2 hours' WHERE id = $1`, [c.paymentId]);
    const secret = randomBytes(32).toString("base64url");
    const call = (h: Record<string, string>, s: string | undefined) =>
      handleRecoverPaymentsJob(new Request("http://localhost/api/v1/internal/jobs/recover-payments", { headers: h }), { cronSecret: () => s, recovery: () => rdeps() });
    expect((await call({}, undefined)).status).toBe(503);
    expect((await call({ authorization: "Bearer nope" }, secret)).status).toBe(401);
    const ok = await call({ authorization: `Bearer ${secret}` }, secret);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    const body = (await ok.json()) as Row;
    expect(body.prolonged).toBeGreaterThanOrEqual(1);
    const text = JSON.stringify(body);
    expect(text).not.toContain(c.paymentId);
    expect(text).not.toContain(c.key);
    expect((await st(c)).pay).toBe("UNKNOWN");
  });
});

it("Q-003 delayed recovery does not accumulate drift or release protected holds",async()=>{
  quiet();const c=await unknown({pg:"none"});
  await fx.q("UPDATE payments SET unknown_since=clock_timestamp()-interval '150 seconds' WHERE id=$1",[c.paymentId]);
  await run();const a=await st(c);
  expect(Math.round((new Date(a.next_requery_at).getTime()-new Date(a.unknown_since).getTime())/1000)).toBe(600);
  expect(a).toMatchObject({pay:"UNKNOWN",holds:["CONFIRMING","CONFIRMING"]});
});


it("Q-003 opens a deduplicated review after 30 minutes without releasing UNKNOWN inventory",async()=>{
  quiet();const c=await unknown({pg:"none"});
  await fx.q("UPDATE payments SET unknown_since=clock_timestamp()-interval '31 minutes' WHERE id=$1",[c.paymentId]);
  const runs=await Promise.all([run({provider:null}),run({provider:null})]);
  expect(runs.reduce((n,r)=>n+r.escalation.reviewCreated,0)).toBeGreaterThanOrEqual(1);
  const cases=await fx.q("SELECT severity,status FROM review_cases WHERE payment_id=$1 AND case_type='PAYMENT_UNKNOWN_PROLONGED'",[c.paymentId]);
  expect(cases).toEqual([{severity:"CRITICAL",status:"OPEN"}]);
  expect(await st(c)).toMatchObject({pay:"UNKNOWN",status:"PAYMENT_UNKNOWN",holds:["CONFIRMING","CONFIRMING"],counted:2});
});
it("Q-003 reports 10-minute and imminent alert eligibility without premature review",async()=>{
  quiet();const c=await unknown({pg:"none"});
  await fx.q("UPDATE payments SET unknown_since=clock_timestamp()-interval '11 minutes' WHERE id=$1",[c.paymentId]);
  await fx.q("UPDATE show_sessions SET starts_at=clock_timestamp()+interval '12 hours' WHERE id=(SELECT show_session_id FROM orders WHERE id=$1)",[c.orderId]);
  const result=await run({provider:null});
  expect(result.escalation.alertDue).toBeGreaterThanOrEqual(1);
  expect(result.escalation.imminent).toBeGreaterThanOrEqual(1);
  // Repeated/concurrent recovery must not duplicate the same immediate escalation.
  await Promise.all([run({provider:null}),run({provider:null})]);
  const alerts=await fx.q("SELECT code,severity FROM operational_alerts WHERE dedupe_key LIKE $1 ORDER BY code",["payment:"+c.paymentId+":%"]);
  expect(alerts).toEqual([{code:"PAYMENT_UNKNOWN_IMMINENT",severity:"CRITICAL"}]);
  expect(await fx.q("SELECT id FROM review_cases WHERE payment_id=$1 AND case_type='PAYMENT_UNKNOWN_PROLONGED'",[c.paymentId])).toHaveLength(0);
  expect(await st(c)).toMatchObject({pay:"UNKNOWN",holds:["CONFIRMING","CONFIRMING"]});
});


it("targeted recovery respects the current lease and never claims unrelated payments",async()=>{
 quiet();const a=await unknown({pg:"approved"}),b=await unknown({pg:"approved"});
 const g=gatedProvider();
 const active=runTargetedPaymentRecovery(rdeps({provider:g.p}),a.paymentId);
 await until(()=>g.waiting.some(w=>w.key===a.key));
 try{
  expect(g.waiting.map(w=>w.key)).toEqual([a.key]);
  expect(await runTargetedPaymentRecovery(rdeps(),a.paymentId)).toMatchObject({kind:"NOT_DUE_OR_INELIGIBLE"});
  expect(await st(b)).toMatchObject({pay:"UNKNOWN",requery_count:0,tickets:0});
 }finally{for(const w of g.waiting)w.answer("real");}
 expect(await active).toMatchObject({kind:"CHECKED",results:{approved:1}});
 expect(await st(a)).toMatchObject({status:"PAID",tickets:2,paid_events:1});
 expect(await runTargetedPaymentRecovery(rdeps(),a.paymentId)).toMatchObject({kind:"NOT_DUE_OR_INELIGIBLE"});
 expect(await runTargetedPaymentRecovery(rdeps(),b.paymentId)).toMatchObject({kind:"CHECKED",results:{approved:1}});
});
import {requeryReviewPayment} from "../../../src/server/admin/review-requery";
import {hashAdminPassword} from "../../../src/server/admin/credentials";
import {loginAdmin} from "../../../src/server/admin/session-store";
import {mkAdmin,insert} from "./helpers/fixtures";
import {runBookingTx} from "../../../src/server/booking/tx";
it("staff requery audits intent and does not close a case on inconclusive lookup",async()=>{
 quiet();const c=await unknown({pg:"none"});
 const a=await mkAdmin(db,{role:"STAFF",password_hash:await hashAdminPassword("review-test-password")});
 const caseRow=await insert(db,"review_cases",{case_type:"PAYMENT_UNKNOWN_PROLONGED",severity:"CRITICAL",status:"OPEN",dedupe_key:"payment:"+c.paymentId,order_id:c.orderId,payment_id:c.paymentId});
 const authDeps={tx:<T>(fn:(tx:import("../../../src/server/db/sql").SqlExecutor)=>Promise<T>)=>runBookingTx(fx.txDeps(),{name:"admin.requery.test",fn}),allowPasswordOnly:true,limitLogin:async()=>{}};
 const session=(await loginAdmin(authDeps,a.email,"review-test-password",null))!;
 const before=await st(c);
 expect(await requeryReviewPayment(authDeps,null,caseRow.id,"확인",()=>{throw new Error("not authorized");})).toBeNull();
 expect(await requeryReviewPayment(authDeps,session.token,caseRow.id,"PG 상태 확인",()=>rdeps())).toMatchObject({kind:"CHECKED",results:{rescheduled:1}});
 expect(await st(c)).toMatchObject({pay:"UNKNOWN",holds:["CONFIRMING","CONFIRMING"],counted:2,requery_count:before.requery_count+1});
 expect(await fx.q("SELECT status FROM review_cases WHERE id=$1",[caseRow.id])).toEqual([{status:"OPEN"}]);
 expect(await fx.q("SELECT action FROM admin_audit_logs WHERE target_id=$1",[caseRow.id])).toEqual([{action:"PAYMENT_REQUERY"}]);
});

it("stale negative lookup cannot release UNKNOWN seats after a newer inconclusive claim",async()=>{
 quiet();const c=await unknown({pg:"none"}),g=gatedProvider();
 const stale=runTargetedPaymentRecovery(rdeps({provider:g.p}),c.paymentId);
 await until(()=>g.waiting.some(w=>w.key===c.key));
 try{
  await due(c);
  expect(await runTargetedPaymentRecovery(rdeps(),c.paymentId)).toMatchObject({kind:"CHECKED",results:{rescheduled:1}});
 }finally{for(const w of g.waiting)w.answer({kind:"REPORTED",state:"ABORTED",providerPaymentId:c.key,merchantPaymentRef:c.ref});}
 expect(await stale).toMatchObject({kind:"CHECKED",results:{lost_claim:1},reasons:{stale_negative_claim:1}});
 expect(await st(c)).toMatchObject({pay:"UNKNOWN",status:"PAYMENT_UNKNOWN",holds:["CONFIRMING","CONFIRMING"],counted:2,tickets:0});
});
