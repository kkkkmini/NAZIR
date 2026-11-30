/**
 * TX1-01~TX1-20, TX3-01~TX3-11 (Step 6 unit 3a, DATABASE §11.6) — Tx1 (confirm entry) and Tx3 (protection elapsed)
 * against a REAL PostgreSQL 16 through the Prisma adapter and the Step 5 booking runner. Orders are created by the real
 * createOrder; expiry is the real Step 5 expireOrder / runExpiryBatch. No provider is involved anywhere.
 *
 * Interleavings are forced with a separate connection that holds the subject's quota row (the first lock of every
 * contender): contenders queue on that row lock in arrival order and run one after another once it is released.
 */
import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { PrismaClient } from "../../../src/generated/prisma/client";
import { runExpiryBatch } from "../../../src/server/booking/expiry-job";
import { expireOrder } from "../../../src/server/booking/order-lifecycle";
import { loadDbPoolConfig } from "../../../src/server/config/db-pool-config";
import { buildPgPoolConfig } from "../../../src/server/db/pg-adapter";
import { enterConfirm, type Tx1Input, type Tx1Outcome } from "../../../src/server/payments/tx1";
import { markConfirmUnknown } from "../../../src/server/payments/tx3";
import { bookingFixtures, type BookingPerson, type BookingWorld } from "./helpers/booking";
import { mkPayment } from "./helpers/fixtures";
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
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

interface Confirmable {
  w: BookingWorld;
  p: BookingPerson;
  orderId: string;
  total: bigint;
  paymentId: string;
  ref: string;
  seats: string[];
}

/** A PENDING order (real createOrder) with a READY attempt for its exact total. */
async function confirmable(seats = 1): Promise<Confirmable> {
  const w = await fx.world();
  const p = await fx.person();
  const r = await fx.createFor(p, w, w.seats.slice(0, seats));
  const orderId = r.body.orderId as string;
  const total = BigInt(r.body.totalAmount as number);
  const pay = await mkPayment(db, orderId, { requested_amount: total });
  return { w, p, orderId, total, paymentId: pay.id as string, ref: pay.merchant_payment_ref as string, seats: w.seats.slice(0, seats) };
}

const key = () => `pk_${randomUUID().replace(/-/g, "")}`;
const input = (c: Confirmable, o: Partial<Tx1Input> = {}): Tx1Input => ({ provider: "MOCK", merchantPaymentRef: c.ref, providerPaymentId: key(), amount: c.total, ...o });
const tx1 = (i: Tx1Input, deps = fx.txDeps()) => enterConfirm(deps, i);
const tx3 = (orderId: string, deps = fx.txDeps()) => markConfirmUnknown(deps, orderId);

/** Everything Tx1 / Tx3 / expireOrder may write for one order, as one comparable object. */
async function full(orderId: string) {
  const [o] = await fx.q(
    `SELECT o.status, o.confirm_protected_until, o.closed_at, o.hold_expires_at,
            (SELECT counted_seats FROM purchase_quotas q WHERE q.identity_subject_id = o.identity_subject_id AND q.show_session_id = o.show_session_id) AS counted,
            (SELECT json_agg(json_build_object('id', p.id, 'status', p.status, 'key', p.provider_payment_id, 'started', p.confirm_started_at,
                     'unknownSince', p.unknown_since, 'nextRequery', p.next_requery_at, 'canceled', p.canceled_at) ORDER BY p.created_at, p.id)
               FROM payments p WHERE p.order_id = o.id) AS payments,
            (SELECT array_agg(h.status ORDER BY h.session_seat_id) FROM seat_holds h WHERE h.order_id = o.id) AS holds,
            (SELECT array_agg(s.status ORDER BY s.id) FROM session_seats s JOIN order_items i ON i.session_seat_id = s.id WHERE i.order_id = o.id) AS seats,
            (SELECT array_agg(l.from_status || '>' || l.to_status || ':' || l.source ORDER BY l.created_at, l.id) FROM order_status_logs l WHERE l.order_id = o.id) AS order_logs,
            (SELECT array_agg(l.from_status || '>' || l.to_status || ':' || l.source ORDER BY l.created_at, l.id)
               FROM payment_status_logs l JOIN payments p ON p.id = l.payment_id WHERE p.order_id = o.id) AS payment_logs,
            (SELECT array_agg(e.event_type || ':' || e.aggregate_version ORDER BY e.aggregate_version) FROM outbox_events e WHERE e.aggregate_id = o.id) AS outbox
       FROM orders o WHERE o.id = $1`,
    [orderId],
  );
  return o;
}

/** Number of backends of this test database currently waiting on a lock. */
async function lockWaiters(): Promise<number> {
  const [r] = await fx.q<{ n: number }>(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`);
  return r.n;
}
async function untilWaiters(n: number): Promise<void> {
  for (let i = 0; i < 500; i++) {
    if ((await lockWaiters()) >= n) return;
    await pause(10);
  }
  throw new Error(`expected ${n} lock waiters`);
}

/** Holds the subject's quota row in another connection; `release()` rolls it back. */
async function holdQuota(c: Confirmable) {
  const holder = await db.pool.connect();
  await holder.query("BEGIN");
  await holder.query(`SELECT 1 FROM purchase_quotas WHERE identity_subject_id = $1 AND show_session_id = $2 FOR UPDATE`, [c.p.subjectId, c.w.sessionId]);
  let open = true;
  return {
    release: async () => {
      if (!open) return;
      open = false;
      await holder.query("ROLLBACK");
      holder.release();
    },
  };
}

/** The order's rows after the quota row (order, payments, seats, holds) can be locked by another connection without waiting. */
async function expectLockFree(c: Confirmable) {
  const probe = await db.pool.connect();
  try {
    await probe.query("BEGIN");
    await probe.query(`SELECT 1 FROM orders WHERE id = $1 FOR UPDATE NOWAIT`, [c.orderId]);
    await probe.query(`SELECT 1 FROM payments WHERE order_id = $1 FOR UPDATE NOWAIT`, [c.orderId]);
    await probe.query(`SELECT 1 FROM session_seats WHERE id = ANY($1::uuid[]) FOR UPDATE NOWAIT`, [c.seats]);
    await probe.query(`SELECT 1 FROM seat_holds WHERE order_id = $1 FOR UPDATE NOWAIT`, [c.orderId]);
  } finally {
    await probe.query("ROLLBACK");
    probe.release();
  }
}

/** Installs a failing trigger on a table for the duration of `body` (failure injection after earlier writes). */
async function withFailingInsert<T>(table: "order_status_logs" | "payment_status_logs", body: () => Promise<T>): Promise<T> {
  const fn = `tx_test_fail_${randomUUID().replace(/-/g, "")}`;
  await fx.q(`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected failure'; END; $$`);
  await fx.q(`CREATE TRIGGER ${fn} BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION ${fn}()`);
  try {
    return await body();
  } finally {
    await fx.q(`DROP TRIGGER ${fn} ON ${table}`);
    await fx.q(`DROP FUNCTION ${fn}()`);
  }
}

/** Result A of Tx1 vs expireOrder: everything protected for the payment. */
function expectStateA(s: Row, n: number, k: string) {
  expect(s).toMatchObject({ status: "PAYMENT_CONFIRMING", closed_at: null, counted: n, holds: Array(n).fill("CONFIRMING") });
  expect(s.confirm_protected_until).not.toBeNull();
  expect(s.payments).toEqual([expect.objectContaining({ status: "CONFIRMING", key: k })]);
  expect(s.seats).toEqual(Array(n).fill("AVAILABLE"));
}
/** Result B: the order expired as a whole, the attempt canceled, the key never stored. */
function expectStateB(s: Row, n: number) {
  expect(s).toMatchObject({ status: "EXPIRED", counted: 0, holds: Array(n).fill("EXPIRED"), confirm_protected_until: null });
  expect(s.closed_at).not.toBeNull();
  expect(s.payments).toEqual([expect.objectContaining({ status: "CANCELED", key: null })]);
}

const confirmingOutcome = (o: Tx1Outcome) => (o.kind === "confirming" ? o : null);

describe("TX1 confirm entry", () => {
  it("TX1-01 single seat: payment CONFIRMING with the key and start time, order PAYMENT_CONFIRMING with instant + 3 min, hold CONFIRMING, logs; counter, seats and outbox unchanged", async () => {
    const c = await confirmable(1);
    const before = await full(c.orderId);
    const i = input(c);
    const r = confirmingOutcome(await tx1(i));
    expect(r).toMatchObject({ kind: "confirming", orderId: c.orderId, paymentId: c.paymentId, merchantPaymentRef: c.ref, providerPaymentId: i.providerPaymentId, amount: c.total });
    const s = await full(c.orderId);
    expectStateA(s, 1, i.providerPaymentId);
    expect(s.order_logs).toEqual([...before.order_logs, "PENDING>PAYMENT_CONFIRMING:RETURN"]);
    expect(s.payment_logs).toEqual(["READY>CONFIRMING:RETURN"]);
    expect(s.outbox).toEqual(before.outbox);
    // exactly 3 minutes after the decision instant, which is also confirm_started_at; before hold_expires_at
    const [d] = await fx.q(
      `SELECT o.confirm_protected_until - p.confirm_started_at = interval '3 minutes' AS three, p.confirm_started_at < o.hold_expires_at AS before_expiry
         FROM orders o JOIN payments p ON p.order_id = o.id WHERE o.id = $1`,
      [c.orderId],
    );
    expect(d).toEqual({ three: true, before_expiry: true });
    expect(r!.confirmProtectedUntil.getTime() - r!.decidedAt.getTime()).toBe(180_000);
  });

  it("TX1-02 four seats (per-person maximum) move together: all four holds CONFIRMING in the same commit", async () => {
    const c = await confirmable(4);
    const i = input(c);
    expect((await tx1(i)).kind).toBe("confirming");
    expectStateA(await full(c.orderId), 4, i.providerPaymentId);
  });

  it("TX1-03 one hold of three not ACTIVE → HOLDS_NOT_ACTIVE, nothing written (the other holds stay ACTIVE)", async () => {
    const c = await confirmable(3);
    await fx.q(`UPDATE seat_holds SET status = 'EXPIRED', ended_at = now(), updated_at = now() WHERE id = (SELECT id FROM seat_holds WHERE order_id = $1 ORDER BY id LIMIT 1)`, [c.orderId]);
    const before = await full(c.orderId);
    expect(await tx1(input(c))).toMatchObject({ kind: "refused", reason: "HOLDS_NOT_ACTIVE", disposition: { kind: "NO_CHANGE" } });
    expect(await full(c.orderId)).toEqual(before);
  });

  it("TX1-04 a seat that is not AVAILABLE under a live hold (BLOCKED) → INCONSISTENT_STATE, nothing written", async () => {
    const c = await confirmable(2);
    await fx.q(`UPDATE session_seats SET status = 'BLOCKED', updated_at = now() WHERE id = $1`, [c.seats[1]]);
    const before = await full(c.orderId);
    expect(await tx1(input(c))).toMatchObject({ kind: "refused", reason: "INCONSISTENT_STATE", disposition: { kind: "NO_CHANGE" } });
    expect(await full(c.orderId)).toEqual(before);
  });

  it("TX1-04b Tx1 locks the seats (§13.2 step 5): a seat writer that holds the seat row first and BLOCKs it is seen after its commit → INCONSISTENT_STATE, nothing written", async () => {
    const c = await confirmable(2);
    const before = await full(c.orderId);
    const writer = await db.pool.connect();
    try {
      await writer.query("BEGIN");
      await writer.query(`SELECT 1 FROM session_seats WHERE id = $1 FOR UPDATE`, [c.seats[0]]);
      const pending = tx1(input(c));
      await untilWaiters(1); // Tx1 waits on the seat row (it already holds quota, order and payment)
      await writer.query(`UPDATE session_seats SET status = 'BLOCKED', updated_at = now() WHERE id = $1`, [c.seats[0]]);
      await writer.query("COMMIT");
      expect(await pending).toMatchObject({ kind: "refused", reason: "INCONSISTENT_STATE", disposition: { kind: "NO_CHANGE" } });
    } finally {
      writer.release();
    }
    expect({ ...(await full(c.orderId)), seats: before.seats }).toEqual(before);
  });

  it("TX1-05 a failure after the first writes (injected on the last INSERT) rolls everything back; a retry then succeeds", async () => {
    const c = await confirmable(2);
    const before = await full(c.orderId);
    quiet();
    await withFailingInsert("order_status_logs", async () => {
      await expect(tx1(input(c))).rejects.toThrow();
    });
    expect(await full(c.orderId)).toEqual(before);
    const i = input(c);
    expect((await tx1(i)).kind).toBe("confirming");
    expectStateA(await full(c.orderId), 2, i.providerPaymentId);
  });

  it("TX1-06 the same return twice: the second is PAYMENT_NOT_READY / NO_CHANGE (no second log)", async () => {
    const c = await confirmable(1);
    const i = input(c);
    expect((await tx1(i)).kind).toBe("confirming");
    const after = await full(c.orderId);
    expect(await tx1(i)).toMatchObject({ kind: "refused", reason: "PAYMENT_NOT_READY", disposition: { kind: "NO_CHANGE" }, paymentStatus: "CONFIRMING", orderStatus: "PAYMENT_CONFIRMING" });
    expect(await full(c.orderId)).toEqual(after);
  });

  it("TX1-07 a different key for an attempt already confirming: PAYMENT_NOT_READY, the stored key is not replaced", async () => {
    const c = await confirmable(1);
    const i = input(c);
    await tx1(i);
    const after = await full(c.orderId);
    expect(await tx1({ ...i, providerPaymentId: key() })).toMatchObject({ kind: "refused", reason: "PAYMENT_NOT_READY" });
    expect(await full(c.orderId)).toEqual(after);
  });

  it("TX1-08 a key already stored on another order's attempt → PAYMENT_KEY_CONFLICT, the second order is untouched and can still proceed with its own key", async () => {
    const a = await confirmable(1);
    const b = await confirmable(1);
    const k = key();
    expect((await tx1(input(a, { providerPaymentId: k }))).kind).toBe("confirming");
    const before = await full(b.orderId);
    expect(await tx1(input(b, { providerPaymentId: k }))).toMatchObject({ kind: "refused", reason: "PAYMENT_KEY_CONFLICT", disposition: { kind: "NO_CHANGE" } });
    expect(await full(b.orderId)).toEqual(before);
    expect((await tx1(input(b))).kind).toBe("confirming");
  });

  it("TX1-09 concurrent key race decided by the unique index (uncommitted owner): PAYMENT_KEY_CONFLICT after the owner commits, nothing written", async () => {
    const a = await confirmable(1);
    const b = await confirmable(1);
    const k = key();
    const owner = await db.pool.connect();
    try {
      await owner.query("BEGIN");
      await owner.query(`UPDATE payments SET provider_payment_id = $2 WHERE id = $1`, [a.paymentId, k]); // not visible to b's pre-check
      const before = await full(b.orderId);
      quiet();
      const pending = tx1(input(b, { providerPaymentId: k }));
      await untilWaiters(1); // b's UPDATE waits on the unique index entry
      await owner.query("COMMIT");
      expect(await pending).toMatchObject({ kind: "refused", reason: "PAYMENT_KEY_CONFLICT", disposition: { kind: "NO_CHANGE" } });
      expect(await full(b.orderId)).toEqual(before);
    } finally {
      owner.release();
    }
  });

  it("TX1-10 ten concurrent identical returns: exactly one confirming, nine PAYMENT_NOT_READY, one log each", async () => {
    const c = await confirmable(2);
    const i = input(c);
    const res = await Promise.all(Array.from({ length: 10 }, () => tx1(i)));
    expect(res.filter((r) => r.kind === "confirming")).toHaveLength(1);
    expect(res.filter((r) => r.kind === "refused" && r.reason === "PAYMENT_NOT_READY")).toHaveLength(9);
    const s = await full(c.orderId);
    expectStateA(s, 2, i.providerPaymentId);
    expect(s.payment_logs).toEqual(["READY>CONFIRMING:RETURN"]);
  });

  it("TX1-11 ten concurrent returns with different keys for one attempt: one wins, its key is the stored one", async () => {
    const c = await confirmable(1);
    const inputs = Array.from({ length: 10 }, () => input(c));
    const res = await Promise.all(inputs.map((i) => tx1(i)));
    const won = res.map(confirmingOutcome).filter((x) => x !== null);
    expect(won).toHaveLength(1);
    expectStateA(await full(c.orderId), 1, won[0]!.providerPaymentId);
  });

  it("TX1-12 Tx1 racing a createOrder for the same seat by another buyer: no deadlock, the other buyer gets SEAT_UNAVAILABLE", async () => {
    quiet();
    for (let round = 0; round < 5; round++) {
      const c = await confirmable(2);
      const other = await fx.person();
      const i = input(c);
      const [r, o] = await Promise.allSettled([tx1(i), fx.createFor(other, c.w, [c.seats[1], c.w.seats[5]])]);
      expect(r).toMatchObject({ status: "fulfilled", value: { kind: "confirming" } });
      expect(o).toMatchObject({ status: "rejected", reason: { code: "SEAT_UNAVAILABLE" } });
      expectStateA(await full(c.orderId), 2, i.providerPaymentId);
    }
  });

  it("TX1-13 A-055 forged amount first, genuine second: forged is RETURN_AMOUNT_MISMATCH / NO_CHANGE (nothing at all written), genuine proceeds with the same attempt", async () => {
    const c = await confirmable(2);
    const before = await full(c.orderId);
    const genuine = input(c);
    for (const amount of [c.total - BigInt(1), c.total + BigInt(1000), BigInt(1)])
      expect(await tx1({ ...genuine, amount })).toMatchObject({ kind: "refused", reason: "RETURN_AMOUNT_MISMATCH", disposition: { kind: "NO_CHANGE" }, paymentStatus: "READY" });
    expect(await full(c.orderId)).toEqual(before);
    expect(await tx1(genuine)).toMatchObject({ kind: "confirming", paymentId: c.paymentId, amount: c.total });
    expectStateA(await full(c.orderId), 2, genuine.providerPaymentId);
  });

  it("TX1-14 A-055 genuine first, forged second: the forged return is PAYMENT_NOT_READY and changes nothing", async () => {
    const c = await confirmable(1);
    const genuine = input(c);
    await tx1(genuine);
    const after = await full(c.orderId);
    expect(await tx1({ ...genuine, amount: c.total + BigInt(1) })).toMatchObject({ kind: "refused", reason: "PAYMENT_NOT_READY", disposition: { kind: "NO_CHANGE" } });
    expect(await full(c.orderId)).toEqual(after);
  });

  it("TX1-15 A-055 a forged amount on an EXPIRED hold does not even trigger the expiry path (the order stays PENDING for the expiry job)", async () => {
    const c = await confirmable(1);
    await fx.makeDue(c.orderId, 5000);
    const before = await full(c.orderId);
    expect(await tx1(input(c, { amount: c.total + BigInt(1) }))).toMatchObject({ kind: "refused", reason: "RETURN_AMOUNT_MISMATCH", disposition: { kind: "NO_CHANGE" } });
    expect(await full(c.orderId)).toEqual(before);
  });

  it("TX1-16 hold boundary: just before expiry → confirming (decision instant < hold_expires_at); just after → HOLD_EXPIRED, Step 5 expireOrder ends the order in its own transaction", async () => {
    const early = await confirmable(2);
    await fx.q(`UPDATE orders SET hold_expires_at = clock_timestamp() + interval '1500 milliseconds' WHERE id = $1`, [early.orderId]);
    const r = confirmingOutcome(await tx1(input(early)));
    expect(r).not.toBeNull();
    const [e] = await fx.q(`SELECT p.confirm_started_at < o.hold_expires_at AS ok FROM orders o JOIN payments p ON p.order_id = o.id WHERE o.id = $1`, [early.orderId]);
    expect(e.ok).toBe(true);

    const late = await confirmable(2);
    await fx.q(`UPDATE orders SET hold_expires_at = clock_timestamp() - interval '1 millisecond' WHERE id = $1`, [late.orderId]);
    const res = await tx1(input(late));
    expect(res).toMatchObject({ kind: "refused", reason: "HOLD_EXPIRED", disposition: { kind: "EXPIRE_ORDER" }, expiry: { kind: "expired", orderId: late.orderId, seats: 2 } });
    const s = await full(late.orderId);
    expectStateB(s, 2);
    expect(s.order_logs.at(-1)).toBe("PENDING>EXPIRED:SYSTEM");
    expect(s.payment_logs).toEqual(["READY>CANCELED:SYSTEM"]);
  });

  it("TX1-17 the decision instant is taken AFTER the locks: a Tx1 queued behind the quota lock past hold_expires_at sees the hold expired", async () => {
    const c = await confirmable(1);
    await fx.q(`UPDATE orders SET hold_expires_at = clock_timestamp() + interval '400 milliseconds' WHERE id = $1`, [c.orderId]);
    const h = await holdQuota(c);
    const pending = tx1(input(c));
    await untilWaiters(1);
    await pause(700); // hold_expires_at passes while Tx1 waits (its transaction started before it)
    await h.release();
    expect(await pending).toMatchObject({ kind: "refused", reason: "HOLD_EXPIRED", expiry: { kind: "expired" } });
    expectStateB(await full(c.orderId), 1);
  });

  it("TX1-18 lock order: while Tx1 waits on the quota row it holds no order / payment / seat / hold lock (quota → order → …); lock timeout → DATABASE_BUSY", async () => {
    const c = await confirmable(2);
    const h = await holdQuota(c);
    try {
      const pending = tx1(input(c));
      await untilWaiters(1);
      // a third connection can lock every later row WITHOUT waiting: Tx1 has not taken any of them yet
      await expectLockFree(c);
      await h.release();
      expect((await pending).kind).toBe("confirming");
    } finally {
      await h.release();
    }
    const d = await confirmable(1);
    const h2 = await holdQuota(d);
    try {
      quiet();
      const e = await tx1(input(d), fx.txDeps({ lockTimeoutMs: 200 }, 1)).catch((x) => x);
      expect(e.code).toBe("DATABASE_BUSY");
      expect((await full(d.orderId)).status).toBe("PENDING");
    } finally {
      await h2.release();
    }
  });

  it("TX1-19 unknown reference / other provider / malformed input / replaced (CANCELED) attempt: refused, nothing written", async () => {
    const c = await confirmable(1);
    const before = await full(c.orderId);
    expect(await tx1(input(c, { merchantPaymentRef: `ref_${randomUUID()}` }))).toMatchObject({ kind: "refused", reason: "PAYMENT_NOT_FOUND" });
    expect(await tx1(input(c, { provider: "TOSS" }))).toMatchObject({ kind: "refused", reason: "PROVIDER_MISMATCH" });
    for (const bad of [{ merchantPaymentRef: "x" }, { providerPaymentId: "" }, { providerPaymentId: "a b" }, { amount: BigInt(0) }, { amount: 5 as unknown as bigint }, { provider: "PAYPAL" as "MOCK" }])
      expect(await tx1(input(c, bad))).toMatchObject({ kind: "refused", reason: "INVALID_INPUT" });
    expect(await full(c.orderId)).toEqual(before);

    // the attempt is replaced: old one CANCELED, new one READY (the in-progress partial unique allows only one live attempt)
    await fx.q(`UPDATE payments SET status = 'CANCELED', canceled_at = now() WHERE id = $1`, [c.paymentId]);
    const fresh = await mkPayment(db, c.orderId, { requested_amount: c.total });
    const mid = await full(c.orderId);
    expect(await tx1(input(c))).toMatchObject({ kind: "refused", reason: "PAYMENT_NOT_READY", disposition: { kind: "NO_CHANGE" } });
    expect(await full(c.orderId)).toEqual(mid);
    expect((await tx1(input(c, { merchantPaymentRef: fresh.merchant_payment_ref as string }))).kind).toBe("confirming");
  });

  describe("TX1-20 Tx1 vs Step 5 expireOrder — the result is always A (all CONFIRMING) or B (all EXPIRED), never a mix", () => {
    it("a. Tx1 first, then expireOrder (even long after hold_expires_at): A — expireOrder reports not_pending", async () => {
      const c = await confirmable(2);
      const i = input(c);
      await tx1(i);
      await fx.makeDue(c.orderId, 60 * 60_000);
      expect(await expireOrder(fx.txDeps(), c.orderId)).toEqual({ kind: "not_pending", orderId: c.orderId, status: "PAYMENT_CONFIRMING" });
      while ((await runExpiryBatch(fx.txDeps(), 500)).scanned > 0);
      expectStateA(await full(c.orderId), 2, i.providerPaymentId);
    });

    it("b. expireOrder first (due), then Tx1: B — Tx1 finds the attempt CANCELED and writes nothing", async () => {
      const c = await confirmable(2);
      await fx.makeDue(c.orderId);
      expect((await expireOrder(fx.txDeps(), c.orderId)).kind).toBe("expired");
      const after = await full(c.orderId);
      expect(await tx1(input(c))).toMatchObject({ kind: "refused", reason: "PAYMENT_NOT_READY", disposition: { kind: "NO_CHANGE" } });
      expect(await full(c.orderId)).toEqual(after);
      expectStateB(after, 2);
    });

    it("c. both queued on the quota lock, Tx1 ahead (hold valid): A", async () => {
      const c = await confirmable(2);
      const h = await holdQuota(c);
      const i = input(c);
      const t = tx1(i);
      await untilWaiters(1);
      const x = expireOrder(fx.txDeps(), c.orderId);
      await untilWaiters(2);
      await h.release();
      expect((await t).kind).toBe("confirming");
      expect((await x).kind).toBe("not_pending");
      expectStateA(await full(c.orderId), 2, i.providerPaymentId);
    });

    it("d. both queued on the quota lock, expireOrder ahead (hold due): B", async () => {
      const c = await confirmable(2);
      await fx.makeDue(c.orderId);
      const h = await holdQuota(c);
      const x = expireOrder(fx.txDeps(), c.orderId);
      await untilWaiters(1);
      const t = tx1(input(c));
      await untilWaiters(2);
      await h.release();
      expect((await x).kind).toBe("expired");
      expect(await t).toMatchObject({ kind: "refused", reason: "PAYMENT_NOT_READY" });
      expectStateB(await full(c.orderId), 2);
    });

    it("e. both queued, Tx1 ahead, hold due: Tx1 hands over to expireOrder; the queued expireOrder then finds nothing to do: B", async () => {
      const c = await confirmable(2);
      await fx.makeDue(c.orderId);
      const h = await holdQuota(c);
      const t = tx1(input(c));
      await untilWaiters(1);
      const x = expireOrder(fx.txDeps(), c.orderId);
      await untilWaiters(2);
      await h.release();
      const [tr, xr] = await Promise.all([t, x]);
      expect(tr).toMatchObject({ kind: "refused", reason: "HOLD_EXPIRED" });
      expect([tr.kind === "refused" ? tr.expiry?.kind : null, xr.kind].sort()).toEqual(["expired", "not_pending"]);
      expectStateB(await full(c.orderId), 2);
    });

    it("f. truly concurrent around the expiry instant (24 rounds): every round ends in exactly A or B; both outcomes occur", async () => {
      quiet();
      const seen = { A: 0, B: 0 };
      const offsets = [-200, 400, ...Array.from({ length: 22 }, (_, k) => (k % 11) * 4 - 20)];
      for (const ms of offsets) {
        const c = await confirmable(2);
        await fx.q(`UPDATE orders SET hold_expires_at = clock_timestamp() + $2::int * interval '1 millisecond' WHERE id = $1`, [c.orderId, ms]);
        const i = input(c);
        await Promise.all([tx1(i), expireOrder(fx.txDeps(), c.orderId)]);
        const s = await full(c.orderId);
        if (s.status === "PAYMENT_CONFIRMING") {
          expectStateA(s, 2, i.providerPaymentId);
          seen.A++;
        } else {
          expectStateB(s, 2);
          seen.B++;
        }
      }
      expect(seen.A).toBeGreaterThan(0);
      expect(seen.B).toBeGreaterThan(0);
    });
  });
});

describe("TX3 confirm protection elapsed", () => {
  async function confirming(seats = 2) {
    const c = await confirmable(seats);
    const i = input(c);
    const r = confirmingOutcome(await tx1(i));
    expect(r).not.toBeNull();
    return { ...c, key: i.providerPaymentId, tx1: r! };
  }
  const elapse = (orderId: string, agoMs = 1) =>
    fx.q(`UPDATE orders SET confirm_protected_until = clock_timestamp() - $2::int * interval '1 millisecond' WHERE id = $1`, [orderId, agoMs]);

  /** Result after Tx3: payment UNKNOWN (unknown_since set, next_requery_at untouched), order PAYMENT_UNKNOWN, holds still CONFIRMING. */
  function expectUnknown(s: Row, n: number, k: string) {
    expect(s).toMatchObject({ status: "PAYMENT_UNKNOWN", counted: n, holds: Array(n).fill("CONFIRMING"), closed_at: null });
    expect(s.payments).toEqual([expect.objectContaining({ status: "UNKNOWN", key: k, nextRequery: null })]);
    expect(s.payments[0].unknownSince).not.toBeNull();
    expect(s.seats).toEqual(Array(n).fill("AVAILABLE"));
  }

  it("TX3-01 before the window ends (fresh Tx1): not_due, nothing written", async () => {
    const c = await confirming();
    const before = await full(c.orderId);
    expect(await tx3(c.orderId)).toMatchObject({ kind: "not_due", orderId: c.orderId, paymentId: c.paymentId });
    expect(await full(c.orderId)).toEqual(before);
  });

  it("TX3-02 after the window: payment UNKNOWN, order PAYMENT_UNKNOWN, holds CONFIRMING, counter / seats / outbox unchanged, next_requery_at NOT set, logs SYSTEM", async () => {
    const c = await confirming(3);
    await elapse(c.orderId);
    const before = await full(c.orderId);
    expect(await tx3(c.orderId)).toMatchObject({ kind: "unknown", orderId: c.orderId, paymentId: c.paymentId });
    const s = await full(c.orderId);
    expectUnknown(s, 3, c.key);
    expect(s.outbox).toEqual(before.outbox);
    expect(s.confirm_protected_until).toEqual(before.confirm_protected_until);
    expect(s.order_logs).toEqual([...before.order_logs, "PAYMENT_CONFIRMING>PAYMENT_UNKNOWN:SYSTEM"]);
    expect(s.payment_logs).toEqual(["READY>CONFIRMING:RETURN", "CONFIRMING>UNKNOWN:SYSTEM"]);
    const [d] = await fx.q(`SELECT p.unknown_since >= o.confirm_protected_until AS after FROM orders o JOIN payments p ON p.order_id = o.id WHERE o.id = $1`, [c.orderId]);
    expect(d.after).toBe(true);
  });

  it("TX3-03 boundary (DB clock): polling across confirm_protected_until — every not_due decision is before it, the transition happens at or after it", async () => {
    const c = await confirming(1);
    await fx.q(`UPDATE orders SET confirm_protected_until = clock_timestamp() + interval '300 milliseconds' WHERE id = $1`, [c.orderId]);
    const [{ cpu }] = await fx.q(`SELECT confirm_protected_until AS cpu FROM orders WHERE id = $1`, [c.orderId]);
    const notDue: Date[] = [];
    for (let k = 0; k < 200; k++) {
      const r = await tx3(c.orderId);
      if (r.kind === "unknown") {
        expect(r.decidedAt.getTime()).toBeGreaterThanOrEqual((cpu as Date).getTime());
        break;
      }
      expect(r.kind).toBe("not_due");
      if (r.kind === "not_due") notDue.push(r.decidedAt);
      await pause(15);
    }
    expect(notDue.length).toBeGreaterThan(0);
    for (const at of notDue) expect(at.getTime()).toBeLessThanOrEqual((cpu as Date).getTime()); // ms-truncated; µs check below
    const [d] = await fx.q(`SELECT p.status, p.unknown_since >= o.confirm_protected_until AS at_or_after FROM orders o JOIN payments p ON p.order_id = o.id WHERE o.id = $1`, [c.orderId]);
    expect(d).toEqual({ status: "UNKNOWN", at_or_after: true });
  });

  it("TX3-04 repeated: the second call is not_confirming and writes nothing (one log)", async () => {
    const c = await confirming();
    await elapse(c.orderId);
    expect((await tx3(c.orderId)).kind).toBe("unknown");
    const after = await full(c.orderId);
    expect(await tx3(c.orderId)).toEqual({ kind: "not_confirming", orderId: c.orderId, orderStatus: "PAYMENT_UNKNOWN", paymentStatuses: ["UNKNOWN"] });
    expect(await full(c.orderId)).toEqual(after);
  });

  it("TX3-05 ten concurrent Tx3: exactly one transition, nine not_confirming", async () => {
    const c = await confirming();
    await elapse(c.orderId);
    const res = await Promise.all(Array.from({ length: 10 }, () => tx3(c.orderId)));
    expect(res.filter((r) => r.kind === "unknown")).toHaveLength(1);
    expect(res.filter((r) => r.kind === "not_confirming")).toHaveLength(9);
    const s = await full(c.orderId);
    expectUnknown(s, 2, c.key);
    expect(s.payment_logs).toEqual(["READY>CONFIRMING:RETURN", "CONFIRMING>UNKNOWN:SYSTEM"]);
  });

  it("TX3-06 racing Step 5 expireOrder / runExpiryBatch on a long-due hold: expiry never touches the order, Tx3 still applies once, seats stay protected", async () => {
    const c = await confirming(2);
    await fx.makeDue(c.orderId, 60 * 60_000);
    await elapse(c.orderId);
    const res = await Promise.all([tx3(c.orderId), ...Array.from({ length: 5 }, () => expireOrder(fx.txDeps(), c.orderId)), runExpiryBatch(fx.txDeps(), 500)]);
    expect(res[0]).toMatchObject({ kind: "unknown" });
    for (const r of res.slice(1, 6)) expect(r).toMatchObject({ kind: "not_pending" });
    expectUnknown(await full(c.orderId), 2, c.key);
    expect(await expireOrder(fx.txDeps(), c.orderId)).toEqual({ kind: "not_pending", orderId: c.orderId, status: "PAYMENT_UNKNOWN" });
    quiet();
    for (const seat of c.seats) await expect(fx.createFor(await fx.person(), c.w, [seat])).rejects.toMatchObject({ code: "SEAT_UNAVAILABLE" });
    expectUnknown(await full(c.orderId), 2, c.key);
  });

  it("TX3-07 Tx3 and expireOrder queued in both orders on the quota lock: same final state", async () => {
    for (const tx3First of [true, false]) {
      const c = await confirming(1);
      await fx.makeDue(c.orderId, 60_000);
      await elapse(c.orderId);
      const h = await holdQuota(c);
      const first = tx3First ? tx3(c.orderId) : expireOrder(fx.txDeps(), c.orderId);
      await untilWaiters(1);
      const second = tx3First ? expireOrder(fx.txDeps(), c.orderId) : tx3(c.orderId);
      await untilWaiters(2);
      await h.release();
      const [a, b] = await Promise.all([first, second]);
      const [t, x] = tx3First ? [a, b] : [b, a];
      expect(t).toMatchObject({ kind: "unknown" });
      expect(x).toMatchObject({ kind: "not_pending" });
      expectUnknown(await full(c.orderId), 1, c.key);
    }
  });

  it("TX3-07b lock order: while Tx3 waits on the quota row it holds no order / payment / seat / hold lock", async () => {
    const c = await confirming(2);
    await elapse(c.orderId);
    const h = await holdQuota(c);
    try {
      const pending = tx3(c.orderId);
      await untilWaiters(1);
      await expectLockFree(c);
      await h.release();
      expect((await pending).kind).toBe("unknown");
    } finally {
      await h.release();
    }
  });

  it("TX3-08 a failure after the first writes rolls back both rows (no partial UNKNOWN)", async () => {
    const c = await confirming();
    await elapse(c.orderId);
    const before = await full(c.orderId);
    quiet();
    await withFailingInsert("order_status_logs", async () => {
      await expect(tx3(c.orderId)).rejects.toThrow();
    });
    expect(await full(c.orderId)).toEqual(before);
    expect((await tx3(c.orderId)).kind).toBe("unknown");
  });

  it("TX3-09 late Tx3 after the result was applied (FAILED → order PENDING, or approved for review): not_confirming, nothing written, never UNKNOWN", async () => {
    // failure confirmed, hold time remains (DATABASE §12.1): payment FAILED, holds ACTIVE, order PENDING
    const f = await confirming(1);
    await elapse(f.orderId);
    await fx.q(
      `WITH p AS (UPDATE payments SET status = 'FAILED', failed_at = now(), failure_code = 'TEST' WHERE id = $2 RETURNING 1),
            h AS (UPDATE seat_holds SET status = 'ACTIVE' WHERE order_id = $1 RETURNING 1)
       UPDATE orders SET status = 'PENDING', confirm_protected_until = NULL WHERE id = $1`,
      [f.orderId, f.paymentId],
    );
    const fb = await full(f.orderId);
    expect(await tx3(f.orderId)).toMatchObject({ kind: "not_confirming", orderStatus: "PENDING", paymentStatuses: ["FAILED"] });
    expect(await full(f.orderId)).toEqual(fb);

    // approved with a mismatch (Tx2 review path): payment SUCCEEDED / EXCESS, order REVIEW_REQUIRED, holds CONFIRMING
    const s = await confirming(1);
    await elapse(s.orderId);
    await fx.q(
      `WITH p AS (UPDATE payments SET status = 'SUCCEEDED', role = 'EXCESS', approved_amount = requested_amount + 1, approved_at = now(), pg_transaction_id = $3 WHERE id = $2 RETURNING 1)
       UPDATE orders SET status = 'REVIEW_REQUIRED' WHERE id = $1`,
      [s.orderId, s.paymentId, `txn_${randomUUID()}`],
    );
    const sb = await full(s.orderId);
    expect(await tx3(s.orderId)).toMatchObject({ kind: "not_confirming", orderStatus: "REVIEW_REQUIRED", paymentStatuses: ["SUCCEEDED"] });
    expect(await full(s.orderId)).toEqual(sb);
  });

  it("TX3-10 orders that never entered confirm (PENDING) or unknown ids: nothing written", async () => {
    const c = await confirmable(1);
    const before = await full(c.orderId);
    expect(await tx3(c.orderId)).toMatchObject({ kind: "not_confirming", orderStatus: "PENDING", paymentStatuses: ["READY"] });
    expect(await full(c.orderId)).toEqual(before);
    expect(await tx3(randomUUID())).toMatchObject({ kind: "not_found" });
    expect(await tx3("not-a-uuid")).toMatchObject({ kind: "not_found" });
  });

  it("TX3-11 an inconsistent PAYMENT_CONFIRMING order (one hold not CONFIRMING) is left untouched and reported", async () => {
    const c = await confirming(2);
    await elapse(c.orderId);
    await fx.q(`UPDATE seat_holds SET status = 'ACTIVE' WHERE id = (SELECT id FROM seat_holds WHERE order_id = $1 ORDER BY id LIMIT 1)`, [c.orderId]);
    const before = await full(c.orderId);
    quiet();
    expect(await tx3(c.orderId)).toEqual({ kind: "inconsistent", orderId: c.orderId });
    expect(await full(c.orderId)).toEqual(before);
  });
});
