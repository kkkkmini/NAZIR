/**
 * TX2E-01~TX2E-16 (Step 6 unit 3b) — Tx2 EXCESS settlement against a REAL PostgreSQL 16 through the Prisma adapter and
 * the Step 5 runner, with the REAL Step 5 createOrder / expireOrder / cancelOrder / runExpiryBatch and Tx1.
 * A PAID order is produced by one raw-SQL transaction shaped like §11.7 (stand-in for the later sale unit).
 */
import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { PrismaClient } from "../../../src/generated/prisma/client";
import { runExpiryBatch } from "../../../src/server/booking/expiry-job";
import { cancelOrder, expireOrder } from "../../../src/server/booking/order-lifecycle";
import { loadDbPoolConfig } from "../../../src/server/config/db-pool-config";
import { buildPgPoolConfig } from "../../../src/server/db/pg-adapter";
import { sha256Hex } from "../../../src/server/lib/crypto/hmac";
import type { NormalizedApprovedPayment } from "../../../src/server/payments/providers/types";
import type { ApprovalPolicy } from "../../../src/server/payments/state-machine";
import { enterConfirm } from "../../../src/server/payments/tx1";
import { markConfirmUnknown } from "../../../src/server/payments/tx3";
import { settleExcessApproval, type ExcessApprovalInput } from "../../../src/server/payments/tx2-excess";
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
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const key = () => `pk_${randomUUID().replace(/-/g, "")}`;

interface Pending {
  w: BookingWorld;
  p: BookingPerson;
  orderId: string;
  total: bigint;
  seats: string[];
}
async function pending(seats = 2): Promise<Pending> {
  const w = await fx.world();
  const p = await fx.person();
  const r = await fx.createFor(p, w, w.seats.slice(0, seats));
  return { w, p, orderId: r.body.orderId as string, total: BigInt(r.body.totalAmount as number), seats: w.seats.slice(0, seats) };
}
const failedPayment = (o: Pending, k: string | null = key()) =>
  mkPayment(db, o.orderId, { status: "FAILED", requested_amount: o.total, provider_payment_id: k, failed_at: new Date(), failure_code: "DECLINED_TEST" });
const canceledPayment = (o: Pending) => mkPayment(db, o.orderId, { status: "CANCELED", requested_amount: o.total, canceled_at: new Date() });

function approved(pay: Row, o: Partial<NormalizedApprovedPayment> = {}): NormalizedApprovedPayment {
  return {
    providerPaymentId: (pay.provider_payment_id as string | null) ?? key(),
    merchantPaymentRef: pay.merchant_payment_ref as string,
    merchantId: "unverified_mid",
    approvedAmount: BigInt(pay.requested_amount as string),
    currency: "KRW",
    approvedAt: new Date("2026-11-28T09:00:00.000Z"),
    pgTransactionId: `txn_${randomUUID().replace(/-/g, "")}`,
    methodType: "CARD",
    methodRaw: "카드",
    cardCompany: "SHINHAN",
    easyPayProvider: null,
    unmapped: [],
    ...o,
  };
}
/** Injected merchant id allowlist (test value, not a real MID). The default approval's mId is listed. */
const EXCESS_POLICY: ApprovalPolicy = { allowList: { card: false, cardCompanies: [], easyPayProviders: [] }, expectedMerchantIds: ["unverified_mid"] };
const settle = (a: NormalizedApprovedPayment, source: ExcessApprovalInput["source"] = "PG_REQUERY", deps = fx.txDeps(), policy = EXCESS_POLICY) =>
  settleExcessApproval(deps, { provider: "MOCK", approved: a, source }, policy);

/** Everything this unit may (or must not) touch for one order. */
async function full(orderId: string) {
  const [o] = await fx.q(
    `SELECT o.status, o.closed_at, o.confirmed_payment_id, o.paid_at,
            (SELECT counted_seats FROM purchase_quotas q WHERE q.identity_subject_id = o.identity_subject_id AND q.show_session_id = o.show_session_id) AS counted,
            (SELECT json_agg(json_build_object('id', p.id, 'status', p.status, 'role', p.role, 'key', p.provider_payment_id, 'txn', p.pg_transaction_id,
                     'approved', p.approved_amount, 'at', p.approved_at, 'method', p.method_type, 'raw', p.provider_method_raw, 'card', p.card_company) ORDER BY p.created_at, p.id)
               FROM payments p WHERE p.order_id = o.id) AS payments,
            (SELECT array_agg(h.status ORDER BY h.session_seat_id) FROM seat_holds h WHERE h.order_id = o.id) AS holds,
            (SELECT array_agg(s.status || ':' || COALESCE(s.sold_order_item_id::text, '-') ORDER BY s.id) FROM session_seats s JOIN order_items i ON i.session_seat_id = s.id WHERE i.order_id = o.id) AS seats,
            (SELECT json_agg(json_build_object('id', t.id, 'number', t.ticket_number, 'status', t.status) ORDER BY t.ticket_number) FROM tickets t JOIN order_items i ON i.id = t.order_item_id WHERE i.order_id = o.id) AS tickets,
            (SELECT array_agg(l.from_status || '>' || l.to_status || ':' || l.source ORDER BY l.created_at, l.id) FROM order_status_logs l WHERE l.order_id = o.id) AS order_logs,
            (SELECT array_agg(l.from_status || '>' || l.to_status || ':' || l.source ORDER BY l.created_at, l.id) FROM payment_status_logs l JOIN payments p ON p.id = l.payment_id WHERE p.order_id = o.id) AS payment_logs,
            (SELECT json_agg(json_build_object('type', r.case_type, 'severity', r.severity, 'status', r.status, 'dedupe', r.dedupe_key, 'order', r.order_id, 'payment', r.payment_id) ORDER BY r.created_at, r.id)
               FROM review_cases r WHERE r.order_id = o.id) AS cases,
            (SELECT array_agg(e.event_type || ':' || e.aggregate_version ORDER BY e.aggregate_version) FROM outbox_events e WHERE e.aggregate_id = o.id) AS outbox
       FROM orders o WHERE o.id = $1`,
    [orderId],
  );
  return o;
}
const paymentRow = async (id: string) => (await fx.q(`SELECT * FROM payments WHERE id = $1`, [id]))[0];

function expectExcess(row: Row, a: NormalizedApprovedPayment) {
  expect(row).toMatchObject({
    status: "SUCCEEDED",
    role: "EXCESS",
    approved_amount: a.approvedAmount.toString(),
    pg_transaction_id: a.pgTransactionId,
    provider_payment_id: a.providerPaymentId,
    method_type: "CARD",
    provider_method_raw: "카드",
    card_company: "SHINHAN",
  });
  expect((row.approved_at as Date).toISOString()).toBe(a.approvedAt!.toISOString());
}
const caseOf = (orderId: string, paymentId: string) => ({ type: "EXCESS_PAYMENT", severity: "CRITICAL", status: "OPEN", dedupe: `payment:${paymentId}`, order: orderId, payment: paymentId });

/** A PAID order exactly as §11.7 leaves it (one transaction): PRIMARY payment, holds CONVERTED, seats SOLD, tickets. */
async function paidOrder(seats = 2) {
  const o = await pending(seats);
  const k = key();
  const primary = await mkPayment(db, o.orderId, { status: "READY", requested_amount: o.total });
  const c = await db.pool.connect();
  try {
    await c.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    await c.query(
      `UPDATE payments SET status = 'SUCCEEDED', role = 'PRIMARY', approved_amount = requested_amount, approved_at = now(), provider_payment_id = $2, pg_transaction_id = $3 WHERE id = $1`,
      [primary.id, k, `txn_${randomUUID()}`],
    );
    await c.query(`UPDATE seat_holds SET status = 'CONVERTED', ended_at = now() WHERE order_id = $1`, [o.orderId]);
    await c.query(
      `UPDATE session_seats s SET status = 'SOLD', sold_order_item_id = i.id FROM order_items i WHERE i.session_seat_id = s.id AND i.order_id = $1`,
      [o.orderId],
    );
    await c.query(
      `INSERT INTO tickets (ticket_number, order_item_id, session_seat_id, status, issued_at)
       SELECT 'T-' || substr(md5(random()::text), 1, 16), i.id, i.session_seat_id, 'ISSUED', now() FROM order_items i WHERE i.order_id = $1`,
      [o.orderId],
    );
    await c.query(`UPDATE orders SET status = 'PAID', confirmed_payment_id = $2, paid_at = now(), closed_at = now() WHERE id = $1`, [o.orderId, primary.id]);
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
  return { ...o, primaryId: primary.id as string };
}

async function lockWaiters(): Promise<number> {
  const [r] = await fx.q<{ n: number }>(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`);
  return r.n;
}
async function untilWaiters(n: number): Promise<void> {
  for (let i = 0; i < 500; i++) {
    if ((await lockWaiters()) >= n) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`expected ${n} lock waiters`);
}
async function holdQuota(o: Pending) {
  const holder = await db.pool.connect();
  await holder.query("BEGIN");
  await holder.query(`SELECT 1 FROM purchase_quotas WHERE identity_subject_id = $1 AND show_session_id = $2 FOR UPDATE`, [o.p.subjectId, o.w.sessionId]);
  return async () => {
    await holder.query("ROLLBACK");
    holder.release();
  };
}
async function withFailingInsert<T>(table: string, run: () => Promise<T>): Promise<T> {
  const fn = `tx2e_fail_${randomUUID().replace(/-/g, "")}`;
  await fx.q(`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected failure'; END; $$`);
  await fx.q(`CREATE TRIGGER ${fn} BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION ${fn}()`);
  try {
    return await run();
  } finally {
    await fx.q(`DROP TRIGGER ${fn} ON ${table}`);
    await fx.q(`DROP FUNCTION ${fn}()`);
  }
}
const cancelAs = (o: Pending) => cancelOrder(fx.txDeps(), o.orderId, { tokenHash: sha256Hex(o.p.token), bindingHash: sha256Hex(o.p.binding) });

describe("TX2E path A — PENDING order, late approval", () => {
  it("TX2E-01 FAILED: payment SUCCEEDED/EXCESS (all evidence in one row), order REVIEW_REQUIRED, holds ACTIVE, seats AVAILABLE, no ticket, counter kept, CRITICAL case", async () => {
    const o = await pending(2);
    const f = await failedPayment(o);
    const before = await full(o.orderId);
    const a = approved(f);
    const r = await settle(a, "WEBHOOK");
    expect(r).toMatchObject({ kind: "settled", path: "PENDING_REVIEW", orderId: o.orderId, paymentId: f.id, reviewCaseCreated: true, canceledReady: [] });
    expectExcess(await paymentRow(f.id), a);
    const s = await full(o.orderId);
    expect(s).toMatchObject({ status: "REVIEW_REQUIRED", closed_at: null, confirmed_payment_id: null, counted: 2, holds: ["ACTIVE", "ACTIVE"], tickets: null });
    expect(s.seats.every((x: string) => x === "AVAILABLE:-")).toBe(true);
    expect(s.cases).toEqual([caseOf(o.orderId, f.id)]);
    expect(s.order_logs).toEqual([...before.order_logs, "PENDING>REVIEW_REQUIRED:WEBHOOK"]);
    expect(s.payment_logs).toEqual(["FAILED>SUCCEEDED:WEBHOOK"]);
    // unit 3c: the excess fact, then the new order status (same transaction, next versions)
    expect(s.outbox).toEqual([...before.outbox, "ORDER_PAYMENT_EXCESS:2", "ORDER_REVIEW_REQUIRED:3"]);
    const [rc] = await fx.q(`SELECT detail FROM review_cases WHERE payment_id = $1`, [f.id]);
    expect(rc.detail).toMatchObject({ path: "PENDING_REVIEW", reasons: ["LATE_APPROVAL_AFTER_FAILURE"], paymentStatusBefore: "FAILED", orderStatus: "REVIEW_REQUIRED" });
    expect(JSON.stringify(rc.detail)).not.toContain(a.providerPaymentId); // no keys / personal data in the case
  });

  it("TX2E-02 CANCELED (replaced attempt, no stored key): same handling; the current READY attempt is CANCELED in the same commit; Tx1 can no longer start", async () => {
    const o = await pending(1);
    const c = await canceledPayment(o);
    const ready = await mkPayment(db, o.orderId, { requested_amount: o.total });
    const a = approved(c);
    const r = await settle(a);
    expect(r).toMatchObject({ kind: "settled", path: "PENDING_REVIEW", canceledReady: [ready.id] });
    expectExcess(await paymentRow(c.id), a);
    const s = await full(o.orderId);
    expect(s).toMatchObject({ status: "REVIEW_REQUIRED", holds: ["ACTIVE"], tickets: null, counted: 1 });
    expect(s.payments.map((p: Row) => p.status)).toEqual(["SUCCEEDED", "CANCELED"]);
    expect(s.payment_logs).toEqual(expect.arrayContaining(["CANCELED>SUCCEEDED:PG_REQUERY", "READY>CANCELED:PG_REQUERY"]));
    expect(s.cases).toEqual([caseOf(o.orderId, c.id)]);
    const [rc] = await fx.q(`SELECT detail FROM review_cases WHERE payment_id = $1`, [c.id]);
    expect(rc.detail.reasons).toEqual(["LATE_APPROVAL_AFTER_CANCEL"]);
    expect(await enterConfirm(fx.txDeps(), { provider: "MOCK", merchantPaymentRef: ready.merchant_payment_ref as string, providerPaymentId: key(), amount: o.total })).toMatchObject({
      kind: "refused",
      reason: "PAYMENT_NOT_READY",
    });
  });

  it("TX2E-03 the approval is recorded even with an unverified MID / unmapped fields (H2/H3 do not block the excess path) — and nothing is ever sold", async () => {
    const o = await pending(1);
    const f = await failedPayment(o);
    const a = approved(f, { merchantId: null, pgTransactionId: null, unmapped: [{ field: "merchantId", reason: "missing" }, { field: "pgTransactionId", reason: "missing" }] });
    expect(await settle(a)).toMatchObject({ kind: "settled", path: "PENDING_REVIEW" });
    expect(await paymentRow(f.id)).toMatchObject({ status: "SUCCEEDED", role: "EXCESS", pg_transaction_id: null });
    const s = await full(o.orderId);
    expect(s.tickets).toBeNull();
    // unit 3c (H3 / M4): the gaps get their own CRITICAL case next to EXCESS_PAYMENT, detail = fixed codes only
    // same transaction → same created_at; compare as a set (sorted by type)
    const byType = (xs: Row[]) => [...xs].sort((a, b) => String(a.type).localeCompare(String(b.type)));
    expect(byType(s.cases)).toEqual(byType([caseOf(o.orderId, f.id), { ...caseOf(o.orderId, f.id), type: "APPROVAL_EVIDENCE_INCOMPLETE" }]));
    const [d] = await fx.q(`SELECT detail FROM review_cases WHERE payment_id = $1 AND case_type = 'APPROVAL_EVIDENCE_INCOMPLETE'`, [f.id]);
    expect(d.detail).toEqual({ gaps: ["merchantId:missing", "pgTransactionId:missing"], recorded: true, path: "PENDING_REVIEW" });
    expect(s.outbox).toEqual(["ORDER_CREATED:1", "ORDER_PAYMENT_EXCESS:2", "ORDER_REVIEW_REQUIRED:3"]);
    const [ev] = await fx.q(`SELECT payload FROM outbox_events WHERE aggregate_id = $1 AND event_type = 'ORDER_REVIEW_REQUIRED'`, [o.orderId]);
    expect(ev.payload).toEqual({ orderNumber: expect.any(String), status: "REVIEW_REQUIRED", caseTypes: ["EXCESS_PAYMENT", "APPROVAL_EVIDENCE_INCOMPLETE"] });
  });
});

describe("TX2E paths B / C — order already settled", () => {
  it("TX2E-04 PAID order (PAY-16): extra payment SUCCEEDED/EXCESS; order PAID, PRIMARY payment, tickets, seats and holds unchanged; no extra ticket; CRITICAL case", async () => {
    const o = await paidOrder(2);
    const extra = await failedPayment(o);
    const before = await full(o.orderId);
    const a = approved(extra);
    expect(await settle(a, "WEBHOOK")).toMatchObject({ kind: "settled", path: "PAID_EXTRA", paymentId: extra.id, canceledReady: [] });
    expectExcess(await paymentRow(extra.id), a);
    const s = await full(o.orderId);
    expect({ status: s.status, closed_at: s.closed_at, paid_at: s.paid_at, confirmed: s.confirmed_payment_id, holds: s.holds, seats: s.seats, tickets: s.tickets, counted: s.counted, order_logs: s.order_logs }).toEqual({
      status: "PAID",
      closed_at: before.closed_at,
      paid_at: before.paid_at,
      confirmed: o.primaryId,
      holds: before.holds,
      seats: before.seats,
      tickets: before.tickets,
      counted: before.counted,
      order_logs: before.order_logs,
    });
    expect(s.payments.find((p: Row) => p.id === o.primaryId)).toEqual(before.payments.find((p: Row) => p.id === o.primaryId));
    expect(s.tickets).toHaveLength(2);
    expect(s.cases).toEqual([caseOf(o.orderId, extra.id)]);
    expect(s.outbox).toEqual([...before.outbox, `ORDER_PAYMENT_EXCESS:${before.outbox.length + 1}`]);
    const [ev] = await fx.q(`SELECT payload FROM outbox_events WHERE aggregate_id = $1 AND event_type = 'ORDER_PAYMENT_EXCESS'`, [o.orderId]);
    expect(ev.payload).toEqual({ orderNumber: expect.any(String), status: "PAID", excessAmount: Number(o.total), path: "PAID_EXTRA" });
  });

  it("TX2E-05 EXPIRED order (FAILED payment) and CANCELED order (canceled attempt): order, closed_at, holds and counter unchanged; EXCESS + CRITICAL case", async () => {
    const e = await pending(2);
    const f = await failedPayment(e);
    await fx.makeDue(e.orderId);
    expect((await expireOrder(fx.txDeps(), e.orderId)).kind).toBe("expired");
    const c = await pending(1);
    const ready = await mkPayment(db, c.orderId, { requested_amount: c.total });
    await cancelAs(c); // the READY attempt becomes CANCELED with the order
    for (const [o, pay] of [
      [e, f],
      [c, ready],
    ] as const) {
      const before = await full(o.orderId);
      const a = approved(pay);
      expect(await settle(a)).toMatchObject({ kind: "settled", path: "CLOSED_ORDER", canceledReady: [] });
      expectExcess(await paymentRow(pay.id), a);
      const s = await full(o.orderId);
      expect({ status: s.status, closed_at: s.closed_at, holds: s.holds, seats: s.seats, counted: s.counted, order_logs: s.order_logs, tickets: s.tickets }).toEqual({
        status: before.status,
        closed_at: before.closed_at,
        holds: before.holds,
        seats: before.seats,
        counted: before.counted,
        order_logs: before.order_logs,
        tickets: null,
      });
      expect(s.cases).toEqual([caseOf(o.orderId, pay.id)]);
    }
  });
});

describe("TX2E idempotency, dedupe and immutability", () => {
  it("TX2E-06 evidence is written once and frozen: a second notification (even with other values) is already_applied; direct edits are refused (23001)", async () => {
    const o = await pending(1);
    const f = await failedPayment(o);
    const a = approved(f);
    await settle(a);
    const after = await full(o.orderId);
    const row = await paymentRow(f.id);
    expect(await settle({ ...a, approvedAmount: a.approvedAmount + BigInt(5), pgTransactionId: "txn_other" }, "WEBHOOK")).toEqual({ kind: "already_applied", orderId: o.orderId, paymentId: f.id });
    expect(await full(o.orderId)).toEqual(after);
    expect(await paymentRow(f.id)).toEqual(row);
    await expect(db.query(`UPDATE payments SET approved_amount = 1 WHERE id = $1`, [f.id])).rejects.toMatchObject({ code: "23001" });
    await expect(db.query(`UPDATE payments SET pg_transaction_id = 'x' WHERE id = $1`, [f.id])).rejects.toMatchObject({ code: "23001" });
  });

  it("TX2E-07 ten concurrent notifications of the same approval: one settlement, nine already_applied, one case, one log", async () => {
    const o = await pending(2);
    const f = await failedPayment(o);
    const a = approved(f);
    const res = await Promise.all(Array.from({ length: 10 }, (_, k) => settle(a, k % 2 ? "WEBHOOK" : "PG_REQUERY")));
    expect(res.filter((r) => r.kind === "settled")).toHaveLength(1);
    expect(res.filter((r) => r.kind === "already_applied")).toHaveLength(9);
    const s = await full(o.orderId);
    expect(s.cases).toHaveLength(1);
    expect(s.payment_logs).toHaveLength(1);
    expect(s.order_logs.filter((l: string | null) => l === "PENDING>REVIEW_REQUIRED:WEBHOOK" || l === "PENDING>REVIEW_REQUIRED:PG_REQUERY")).toHaveLength(1);
  });

  it("TX2E-08 an OPEN case with the same dedupe key already exists: it is reused (no second row, no error)", async () => {
    const o = await pending(1);
    const f = await failedPayment(o);
    const [pre] = await fx.q(`INSERT INTO review_cases (case_type, severity, status, order_id, payment_id, dedupe_key) VALUES ('EXCESS_PAYMENT', 'CRITICAL', 'IN_PROGRESS', $1, $2, $3) RETURNING id`, [
      o.orderId,
      f.id,
      `payment:${f.id}`,
    ]);
    expect(await settle(approved(f))).toMatchObject({ kind: "settled", reviewCaseId: pre.id, reviewCaseCreated: false });
    expect((await full(o.orderId)).cases).toHaveLength(1);
  });

  it("TX2E-09 a RESOLVED case with the same dedupe key does not block a new OPEN case (history kept)", async () => {
    const o = await pending(1);
    const f = await failedPayment(o);
    await fx.q(`INSERT INTO review_cases (case_type, severity, status, order_id, payment_id, dedupe_key, resolved_at) VALUES ('EXCESS_PAYMENT', 'CRITICAL', 'RESOLVED', $1, $2, $3, now())`, [
      o.orderId,
      f.id,
      `payment:${f.id}`,
    ]);
    expect(await settle(approved(f))).toMatchObject({ kind: "settled", reviewCaseCreated: true });
    expect((await full(o.orderId)).cases.map((c: Row) => c.status).sort()).toEqual(["OPEN", "RESOLVED"]);
  });
});

describe("TX2E concurrency, atomicity and Step 5", () => {
  it("TX2E-10 two FAILED payments of one PENDING order approved concurrently: one moves the order (PENDING_REVIEW), the other is ADDITIONAL_EXCESS — both approvals and both cases kept", async () => {
    for (let round = 0; round < 3; round++) {
      const o = await pending(1);
      const f1 = await failedPayment(o);
      const f2 = await failedPayment(o);
      const res = await Promise.all([settle(approved(f1)), settle(approved(f2))]);
      expect(res.map((r) => (r.kind === "settled" ? r.path : r.kind)).sort()).toEqual(["ADDITIONAL_EXCESS", "PENDING_REVIEW"]);
      const s = await full(o.orderId);
      expect(s).toMatchObject({ status: "REVIEW_REQUIRED", holds: ["ACTIVE"], counted: 1, tickets: null });
      expect(s.payments.map((p: Row) => `${p.status}/${p.role}`)).toEqual(["SUCCEEDED/EXCESS", "SUCCEEDED/EXCESS"]);
      expect(s.cases).toHaveLength(2);
    }
  });

  it("TX2E-11 different orders settle concurrently without interference", async () => {
    const os = await Promise.all(Array.from({ length: 6 }, () => pending(1)));
    const fs = await Promise.all(os.map((o) => failedPayment(o)));
    const res = await Promise.all(fs.map((f) => settle(approved(f))));
    expect(res.every((r) => r.kind === "settled")).toBe(true);
  });

  it("TX2E-12 a failure on the last INSERT (review case) or a middle one (order log) rolls everything back; a retry then succeeds", async () => {
    quiet();
    for (const table of ["review_cases", "order_status_logs"]) {
      const o = await pending(1);
      const f = await failedPayment(o);
      const ready = await mkPayment(db, o.orderId, { requested_amount: o.total });
      const before = await full(o.orderId);
      await withFailingInsert(table, async () => {
        await expect(settle(approved(f))).rejects.toThrow();
      });
      expect(await full(o.orderId)).toEqual(before);
      expect((await paymentRow(ready.id)).status).toBe("READY");
      expect(await settle(approved(f))).toMatchObject({ kind: "settled", canceledReady: [ready.id] });
    }
  });

  it("TX2E-13 vs expireOrder (due hold), both arrival orders forced on the quota lock and truly concurrent: always REVIEW_REQUIRED (holds ACTIVE) or EXPIRED + CLOSED_ORDER — the approval is recorded once either way", async () => {
    quiet();
    const outcomes = new Set<string>();
    for (const mode of ["tx2-first", "expire-first", "concurrent", "concurrent", "concurrent"]) {
      const o = await pending(2);
      const f = await failedPayment(o);
      await fx.makeDue(o.orderId);
      let results: unknown[];
      if (mode === "concurrent") results = await Promise.all([settle(approved(f)), expireOrder(fx.txDeps(), o.orderId)]);
      else {
        const release = await holdQuota(o);
        const first = mode === "tx2-first" ? settle(approved(f)) : expireOrder(fx.txDeps(), o.orderId);
        await untilWaiters(1);
        const second = mode === "tx2-first" ? expireOrder(fx.txDeps(), o.orderId) : settle(approved(f));
        await untilWaiters(2);
        await release();
        results = await Promise.all([first, second]);
      }
      const s = await full(o.orderId);
      expect((await paymentRow(f.id)).status).toBe("SUCCEEDED");
      expect(s.cases).toEqual([caseOf(o.orderId, f.id)]);
      expect(s.tickets).toBeNull();
      if (s.status === "REVIEW_REQUIRED") {
        expect(s).toMatchObject({ holds: ["ACTIVE", "ACTIVE"], counted: 2 });
        expect(results).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "settled", path: "PENDING_REVIEW" }), expect.objectContaining({ kind: "not_pending" })]));
      } else {
        expect(s).toMatchObject({ status: "EXPIRED", holds: ["EXPIRED", "EXPIRED"], counted: 0 });
        expect(results).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "settled", path: "CLOSED_ORDER" }), expect.objectContaining({ kind: "expired" })]));
      }
      if (mode === "tx2-first") expect(s.status).toBe("REVIEW_REQUIRED");
      if (mode === "expire-first") expect(s.status).toBe("EXPIRED");
      outcomes.add(s.status);
    }
    expect(outcomes).toEqual(new Set(["REVIEW_REQUIRED", "EXPIRED"]));
  });

  it("TX2E-14 vs cancelOrder: Tx2 first → the owner gets PAYMENT_IN_PROGRESS; cancel first → order CANCELED, the approval is CLOSED_ORDER", async () => {
    const a = await pending(1);
    const fa = await failedPayment(a);
    await settle(approved(fa));
    await expect(cancelAs(a)).rejects.toMatchObject({ code: "PAYMENT_IN_PROGRESS" });
    expect((await full(a.orderId)).status).toBe("REVIEW_REQUIRED");

    const b = await pending(1);
    const fb = await failedPayment(b);
    expect((await cancelAs(b)).status).toBe("CANCELED");
    expect(await settle(approved(fb))).toMatchObject({ kind: "settled", path: "CLOSED_ORDER" });
    expect(await full(b.orderId)).toMatchObject({ status: "CANCELED", holds: ["RELEASED"], counted: 0 });
  });

  it("TX2E-15 after settlement Step 5 never releases or resells the seats (runExpiryBatch on a long-due hold, other buyers): no seat SOLD, no ticket", async () => {
    const o = await pending(2);
    const f = await failedPayment(o);
    await settle(approved(f));
    await fx.makeDue(o.orderId, 60 * 60_000);
    while ((await runExpiryBatch(fx.txDeps(), 500)).scanned > 0);
    expect(await expireOrder(fx.txDeps(), o.orderId)).toEqual({ kind: "not_pending", orderId: o.orderId, status: "REVIEW_REQUIRED" });
    quiet();
    for (const seat of o.seats) await expect(fx.createFor(await fx.person(), o.w, [seat])).rejects.toMatchObject({ code: "SEAT_UNAVAILABLE" });
    const s = await full(o.orderId);
    expect(s).toMatchObject({ status: "REVIEW_REQUIRED", holds: ["ACTIVE", "ACTIVE"], tickets: null });
    expect(s.seats.every((x: string) => x === "AVAILABLE:-")).toBe(true);
  });

  it("TX2E-16 refusals write nothing: normal path (CONFIRMING order), wrong key, unrecordable evidence, key conflict, other provider, unknown / malformed, inconsistent closed order", async () => {
    quiet();
    // normal path: an order waiting for this payment → the sale unit, never here
    const n = await pending(1);
    const ready = await mkPayment(db, n.orderId, { requested_amount: n.total });
    const k = key();
    await enterConfirm(fx.txDeps(), { provider: "MOCK", merchantPaymentRef: ready.merchant_payment_ref as string, providerPaymentId: k, amount: n.total });
    const nb = await full(n.orderId);
    expect(await settle(approved({ ...ready, provider_payment_id: k }))).toMatchObject({ kind: "refused", reason: "NOT_EXCESS_PATH", orderStatus: "PAYMENT_CONFIRMING" });
    expect(await full(n.orderId)).toEqual(nb);

    const o = await pending(1);
    const f = await failedPayment(o);
    const c = await canceledPayment(o);
    const before = await full(o.orderId);
    expect(await settle(approved(f, { providerPaymentId: key() }))).toMatchObject({ kind: "refused", reason: "WRONG_PAYMENT" });
    expect(await settle(approved(c, { providerPaymentId: k }))).toMatchObject({ kind: "refused", reason: "KEY_CONFLICT" }); // key already on n's payment
    expect(await settleExcessApproval(fx.txDeps(), { provider: "TOSS", approved: approved(f), source: "WEBHOOK" }, EXCESS_POLICY)).toMatchObject({ kind: "refused", reason: "PROVIDER_MISMATCH" });
    expect(await settle(approved(f, { merchantPaymentRef: `ref_${randomUUID()}` }))).toMatchObject({ kind: "refused", reason: "PAYMENT_NOT_FOUND" });
    expect(await settle(approved(f, { approvedAmount: BigInt(0) }))).toMatchObject({ kind: "refused", reason: "INVALID_INPUT" });
    expect(await settleExcessApproval(fx.txDeps(), { provider: "MOCK", approved: approved(f), source: "ADMIN" as "WEBHOOK" }, EXCESS_POLICY)).toMatchObject({ kind: "refused", reason: "INVALID_INPUT" });
    expect(await full(o.orderId)).toEqual(before);

    // unrecordable evidence: Unit 3d protects a PENDING order — see TX2E-29 / TX2E-30

    // an EXPIRED order that still has a live hold (inconsistent) is reported, not settled
    const x = await pending(1);
    const fx2 = await failedPayment(x);
    await fx.makeDue(x.orderId);
    await expireOrder(fx.txDeps(), x.orderId);
    await fx.q(`UPDATE seat_holds SET status = 'ACTIVE', ended_at = NULL WHERE order_id = $1`, [x.orderId]);
    const xb = await full(x.orderId);
    expect(await settle(approved(fx2))).toMatchObject({ kind: "refused", reason: "INCONSISTENT_STATE" });
    expect(await full(x.orderId)).toEqual(xb);
  });
});

/** Raw-SQL transaction helper for fixtures shaped like later units (RELEASE_SEATS, refunds). */
async function inTx(body: (c: { query: (sql: string, p?: unknown[]) => Promise<{ rows: Row[] }> }) => Promise<void>) {
  const c = await db.pool.connect();
  try {
    await c.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    await body(c);
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
/** REVIEW_REQUIRED via a first late approval (real Tx2 excess), with a second FAILED attempt left to approve. */
async function reviewWithSecond(seats = 2) {
  const o = await pending(seats);
  const f1 = await failedPayment(o);
  const f2 = await failedPayment(o);
  expect(await settle(approved(f1))).toMatchObject({ path: "PENDING_REVIEW" });
  return { ...o, f1, f2 };
}
/** UNFULFILLED as RELEASE_SEATS (§11.8, Step 8) leaves it: holds RELEASED, counter −n, order closed. */
async function unfulfilled() {
  const r = await reviewWithSecond(2);
  await inTx(async (c) => {
    await c.query(`UPDATE seat_holds SET status = 'RELEASED', released_reason = 'ADMIN_RESOLVED', ended_at = now() WHERE order_id = $1`, [r.orderId]);
    await c.query(`UPDATE purchase_quotas SET counted_seats = counted_seats - 2 WHERE identity_subject_id = $1 AND show_session_id = $2`, [r.p.subjectId, r.w.sessionId]);
    await c.query(`UPDATE orders SET status = 'UNFULFILLED', closed_at = now() WHERE id = $1`, [r.orderId]);
  });
  return r;
}
/** REFUNDED: UNFULFILLED whose EXCESS payment was refunded in full (PAYMENT_EXCESS refund COMPLETED). */
async function refunded() {
  const r = await unfulfilled();
  await inTx(async (c) => {
    await c.query(
      `INSERT INTO refunds (order_id, payment_id, refund_type, provider, total_amount, status) VALUES ($1, $2, 'PAYMENT_EXCESS', 'MOCK', $3, 'COMPLETED')`,
      [r.orderId, r.f1.id, r.total.toString()],
    );
    await c.query(`UPDATE payments SET refunded_amount = approved_amount WHERE id = $1`, [r.f1.id]);
    await c.query(`UPDATE orders SET status = 'REFUNDED' WHERE id = $1`, [r.orderId]);
  });
  return r;
}
/** PAYMENT_CONFIRMING with an older FAILED attempt: the buyer retried and the new attempt passed Tx1. */
async function confirmingWithOld(seats = 2) {
  const o = await pending(seats);
  const old = await failedPayment(o);
  const ready = await mkPayment(db, o.orderId, { requested_amount: o.total });
  const k = key();
  expect((await enterConfirm(fx.txDeps(), { provider: "MOCK", merchantPaymentRef: ready.merchant_payment_ref as string, providerPaymentId: k, amount: o.total })).kind).toBe("confirming");
  return { ...o, old, currentId: ready.id as string, currentRef: ready.merchant_payment_ref as string, currentKey: k };
}
const refundsOf = (orderId: string) => fx.q(`SELECT id, payment_id, refund_type, status, total_amount FROM refunds WHERE order_id = $1 ORDER BY id`, [orderId]);
const orderRow = async (id: string) => (await fx.q(`SELECT * FROM orders WHERE id = $1`, [id]))[0];
/** Everything except the approved payment and the new case/log must be byte-identical. */
function expectUntouched(before: Row, after: Row, paymentId: string) {
  const strip = (x: Row) => ({ ...x, payments: x.payments.filter((p: Row) => p.id !== paymentId), payment_logs: undefined, cases: undefined, outbox: undefined });
  expect(strip(after)).toEqual(strip(before));
  // unit 3c: exactly one ORDER_PAYMENT_EXCESS event, the order status is not re-announced
  const n = (before.outbox ?? []).length;
  expect(after.outbox).toEqual([...(before.outbox ?? []), `ORDER_PAYMENT_EXCESS:${n + 1}`]);
}

describe("TX2E additional late approvals (ADDITIONAL_EXCESS, 2026-11-28)", () => {
  it("TX2E-17 second FAILED approval after the first moved the order to REVIEW_REQUIRED: recorded; order (status, times), holds, counter, other payment untouched; its own case", async () => {
    const r = await reviewWithSecond(2);
    const before = await full(r.orderId);
    const ob = await orderRow(r.orderId);
    const a = approved(r.f2);
    expect(await settle(a, "WEBHOOK")).toMatchObject({ kind: "settled", path: "ADDITIONAL_EXCESS", paymentId: r.f2.id, canceledReady: [], reviewCaseCreated: true });
    expectExcess(await paymentRow(r.f2.id), a);
    const s = await full(r.orderId);
    expectUntouched(before, s, r.f2.id);
    expect(await orderRow(r.orderId)).toEqual(ob);
    expect(s.cases).toEqual([caseOf(r.orderId, r.f1.id), caseOf(r.orderId, r.f2.id)]);
    expect(s.payment_logs).toEqual([...before.payment_logs, "FAILED>SUCCEEDED:WEBHOOK"]);
  });

  it("TX2E-18 FAILED + CANCELED attempts of one PENDING order, approved one after the other (both orders): each recorded with its own case", async () => {
    for (const canceledFirst of [false, true]) {
      const o = await pending(1);
      const f = await failedPayment(o);
      const c = await canceledPayment(o);
      const [first, second] = canceledFirst ? [c, f] : [f, c];
      expect(await settle(approved(first))).toMatchObject({ path: "PENDING_REVIEW" });
      expect(await settle(approved(second))).toMatchObject({ path: "ADDITIONAL_EXCESS" });
      const s = await full(o.orderId);
      expect(s).toMatchObject({ status: "REVIEW_REQUIRED", holds: ["ACTIVE"], counted: 1, tickets: null });
      expect(s.payments.every((p: Row) => p.status === "SUCCEEDED" && p.role === "EXCESS")).toBe(true);
      expect(s.cases.map((x: Row) => x.dedupe).sort()).toEqual([`payment:${f.id}`, `payment:${c.id}`].sort());
    }
  });

  it("TX2E-19 two different approvals queued on the quota lock in two real connections (both arrival orders), then released together: both preserved", async () => {
    for (const firstIs1 of [true, false]) {
      const o = await pending(1);
      const f1 = await failedPayment(o);
      const f2 = await failedPayment(o);
      const release = await holdQuota(o);
      const first = settle(approved(firstIs1 ? f1 : f2));
      await untilWaiters(1);
      const second = settle(approved(firstIs1 ? f2 : f1));
      await untilWaiters(2); // two separate backends wait on the same row lock
      const [{ n }] = await fx.q<{ n: number }>(`SELECT count(DISTINCT pid)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`);
      expect(n).toBeGreaterThanOrEqual(2);
      await release();
      const [a, b] = await Promise.all([first, second]);
      expect(a).toMatchObject({ kind: "settled", path: "PENDING_REVIEW", paymentId: firstIs1 ? f1.id : f2.id });
      expect(b).toMatchObject({ kind: "settled", path: "ADDITIONAL_EXCESS", paymentId: firstIs1 ? f2.id : f1.id });
      const s = await full(o.orderId);
      expect(s.cases).toHaveLength(2);
      expect(s.order_logs.filter((l: string | null) => l?.startsWith("PENDING>REVIEW_REQUIRED"))).toHaveLength(1);
    }
  });

  it("TX2E-20 repeated notifications of the second payment: already_applied, one case, one log; the first payment's case untouched", async () => {
    const r = await reviewWithSecond(1);
    const a = approved(r.f2);
    const res = await Promise.all(Array.from({ length: 6 }, () => settle(a)));
    expect(res.filter((x) => x.kind === "settled")).toHaveLength(1);
    expect(res.filter((x) => x.kind === "already_applied")).toHaveLength(5);
    const s = await full(r.orderId);
    expect(s.cases).toHaveLength(2);
    expect(s.payment_logs.filter((l: string) => l === "FAILED>SUCCEEDED:PG_REQUERY")).toHaveLength(2);
  });

  it("TX2E-21 PAYMENT_CONFIRMING order: an older FAILED attempt's approval is recorded; the CONFIRMING payment, holds, protection window, order and counter are untouched; Tx3 still works afterwards", async () => {
    const r = await confirmingWithOld(2);
    const before = await full(r.orderId);
    const ob = await orderRow(r.orderId);
    const cur = await paymentRow(r.currentId);
    expect(await settle(approved(r.old))).toMatchObject({ kind: "settled", path: "ADDITIONAL_EXCESS" });
    expect(await paymentRow(r.currentId)).toEqual(cur);
    expect(await orderRow(r.orderId)).toEqual(ob);
    const s = await full(r.orderId);
    expectUntouched(before, s, r.old.id);
    expect(s).toMatchObject({ status: "PAYMENT_CONFIRMING", holds: ["CONFIRMING", "CONFIRMING"], counted: 2 });
    // the in-flight attempt still follows its own state machine
    await fx.q(`UPDATE orders SET confirm_protected_until = clock_timestamp() - interval '1 millisecond' WHERE id = $1`, [r.orderId]);
    expect(await markConfirmUnknown(fx.txDeps(), r.orderId)).toMatchObject({ kind: "unknown", paymentId: r.currentId });
  });

  it("TX2E-22 PAYMENT_UNKNOWN order: the UNKNOWN payment, holds CONFIRMING and the order are untouched; the UNKNOWN payment's own approval is NOT taken by this function", async () => {
    const r = await confirmingWithOld(1);
    await fx.q(`UPDATE orders SET confirm_protected_until = clock_timestamp() - interval '1 millisecond' WHERE id = $1`, [r.orderId]);
    expect((await markConfirmUnknown(fx.txDeps(), r.orderId)).kind).toBe("unknown");
    const before = await full(r.orderId);
    const unk = await paymentRow(r.currentId);
    expect(await settle(approved(r.old))).toMatchObject({ kind: "settled", path: "ADDITIONAL_EXCESS" });
    expect(await paymentRow(r.currentId)).toEqual(unk);
    expectUntouched(before, await full(r.orderId), r.old.id);
    quiet();
    const mid = await full(r.orderId);
    expect(await settle(approved({ ...unk, provider_payment_id: r.currentKey }))).toMatchObject({ kind: "refused", reason: "NOT_EXCESS_PATH", paymentStatus: "UNKNOWN" });
    expect(await full(r.orderId)).toEqual(mid);
  });

  it("TX2E-23 UNFULFILLED and REFUNDED orders: status, closed_at, holds RELEASED, counter, refunds and the refunded EXCESS payment untouched; no ticket", async () => {
    for (const make of [unfulfilled, refunded]) {
      const r = await make();
      const before = await full(r.orderId);
      const ob = await orderRow(r.orderId);
      const rb = await refundsOf(r.orderId);
      const p1 = await paymentRow(r.f1.id);
      expect(await settle(approved(r.f2))).toMatchObject({ kind: "settled", path: "ADDITIONAL_EXCESS" });
      expect(await orderRow(r.orderId)).toEqual(ob);
      expect(await refundsOf(r.orderId)).toEqual(rb);
      expect(await paymentRow(r.f1.id)).toEqual(p1);
      const s = await full(r.orderId);
      expectUntouched(before, s, r.f2.id);
      expect(s).toMatchObject({ holds: ["RELEASED", "RELEASED"], counted: 0, tickets: null });
      expect(s.cases).toHaveLength(2);
    }
  });

  it("TX2E-24 existing cases for the second payment: OPEN / IN_PROGRESS reused, RESOLVED does not block a new OPEN case", async () => {
    for (const st of ["OPEN", "IN_PROGRESS", "RESOLVED"]) {
      const r = await reviewWithSecond(1);
      const [pre] = await fx.q(
        `INSERT INTO review_cases (case_type, severity, status, order_id, payment_id, dedupe_key, resolved_at) VALUES ('EXCESS_PAYMENT', 'CRITICAL', $3, $1, $2, $4, $5) RETURNING id`,
        [r.orderId, r.f2.id, st, `payment:${r.f2.id}`, st === "RESOLVED" ? new Date() : null],
      );
      const res = await settle(approved(r.f2));
      if (st === "RESOLVED") expect(res).toMatchObject({ kind: "settled", reviewCaseCreated: true });
      else expect(res).toMatchObject({ kind: "settled", reviewCaseCreated: false, reviewCaseId: pre.id });
      const mine = (await full(r.orderId)).cases.filter((x: Row) => x.payment === r.f2.id);
      expect(mine).toHaveLength(st === "RESOLVED" ? 2 : 1);
    }
  });

  it("TX2E-25 a failure on the review case INSERT or on the payment log rolls back evidence, logs and case of the second approval; a retry succeeds", async () => {
    quiet();
    for (const table of ["review_cases", "payment_status_logs"]) {
      const r = await reviewWithSecond(1);
      const before = await full(r.orderId);
      const pb = await paymentRow(r.f2.id);
      await withFailingInsert(table, async () => {
        await expect(settle(approved(r.f2))).rejects.toThrow();
      });
      expect(await full(r.orderId)).toEqual(before);
      expect(await paymentRow(r.f2.id)).toEqual(pb);
      expect(await settle(approved(r.f2))).toMatchObject({ path: "ADDITIONAL_EXCESS" });
    }
  });

  it("TX2E-26 racing Step 5 on a REVIEW_REQUIRED order (expireOrder ×3, cancelOrder, runExpiryBatch, long-due hold): Step 5 changes nothing, the second approval is recorded once", async () => {
    quiet();
    const r = await reviewWithSecond(2);
    await fx.makeDue(r.orderId, 60 * 60_000);
    const res = await Promise.allSettled([
      settle(approved(r.f2)),
      expireOrder(fx.txDeps(), r.orderId),
      expireOrder(fx.txDeps(), r.orderId),
      expireOrder(fx.txDeps(), r.orderId),
      cancelAs(r),
      runExpiryBatch(fx.txDeps(), 500),
    ]);
    expect(res[0]).toMatchObject({ status: "fulfilled", value: { kind: "settled", path: "ADDITIONAL_EXCESS" } });
    for (const x of res.slice(1, 4)) expect(x).toMatchObject({ status: "fulfilled", value: { kind: "not_pending", status: "REVIEW_REQUIRED" } });
    expect(res[4]).toMatchObject({ status: "rejected", reason: { code: "PAYMENT_IN_PROGRESS" } });
    const s = await full(r.orderId);
    expect(s).toMatchObject({ status: "REVIEW_REQUIRED", holds: ["ACTIVE", "ACTIVE"], counted: 2, tickets: null });
    expect(s.cases).toHaveLength(2);
  });

  it("TX2E-27 a due PENDING order with two FAILED attempts racing expireOrder: whatever the order, both approvals are recorded exactly once and the order is REVIEW_REQUIRED or EXPIRED", async () => {
    quiet();
    const outcomes = new Set<string>();
    for (let round = 0; round < 6; round++) {
      const o = await pending(1);
      const f1 = await failedPayment(o);
      const f2 = await failedPayment(o);
      await fx.makeDue(o.orderId);
      const res = await Promise.all([settle(approved(f1)), expireOrder(fx.txDeps(), o.orderId), settle(approved(f2))]);
      const s = await full(o.orderId);
      expect(s.payments.map((p: Row) => `${p.status}/${p.role}`)).toEqual(["SUCCEEDED/EXCESS", "SUCCEEDED/EXCESS"]);
      expect(s.cases).toHaveLength(2);
      expect(s.tickets).toBeNull();
      const paths = [res[0], res[2]].map((x) => (x.kind === "settled" ? x.path : x.kind)).sort();
      if (s.status === "REVIEW_REQUIRED") expect(paths).toEqual(["ADDITIONAL_EXCESS", "PENDING_REVIEW"]);
      else {
        expect(s).toMatchObject({ status: "EXPIRED", holds: ["EXPIRED"], counted: 0 });
        expect(paths).toEqual(["CLOSED_ORDER", "CLOSED_ORDER"]);
      }
      outcomes.add(s.status);
    }
    expect([...outcomes].every((x) => x === "REVIEW_REQUIRED" || x === "EXPIRED")).toBe(true);
  });

  it("TX2E-28 the excess function never takes a CONFIRMING / UNKNOWN payment's own approval, and refuses inconsistent rows (fail-closed): nothing written", async () => {
    quiet();
    const r = await confirmingWithOld(1);
    const cur = await paymentRow(r.currentId);
    const b = await full(r.orderId);
    expect(await settle(approved({ ...cur, provider_payment_id: r.currentKey }))).toMatchObject({ kind: "refused", reason: "NOT_EXCESS_PATH", paymentStatus: "CONFIRMING" });
    expect(await full(r.orderId)).toEqual(b);
    // REVIEW_REQUIRED order still holding an UNKNOWN payment: Unit 3d records its own approval as EXCESS (TX2E-31);
    // the older FAILED attempt of the same order is still additional EXCESS
    const u = await confirmingWithOld(1);
    await fx.q(`UPDATE orders SET confirm_protected_until = clock_timestamp() - interval '1 millisecond' WHERE id = $1`, [u.orderId]);
    await markConfirmUnknown(fx.txDeps(), u.orderId);
    await fx.q(`UPDATE orders SET status = 'REVIEW_REQUIRED' WHERE id = $1`, [u.orderId]);
    expect(await settle(approved(u.old))).toMatchObject({ kind: "settled", path: "ADDITIONAL_EXCESS" });
    // REVIEW_REQUIRED order with a READY attempt (impossible through the documented paths) → refused
    const x = await reviewWithSecond(1);
    await fx.q(`UPDATE payments SET status = 'CANCELED', canceled_at = now() WHERE id = $1`, [x.f2.id]);
    await mkPayment(db, x.orderId, { requested_amount: x.total });
    const xb = await full(x.orderId);
    expect(await settle(approved(x.f2))).toMatchObject({ kind: "refused", reason: "INCONSISTENT_STATE" });
    expect(await full(x.orderId)).toEqual(xb);
    // PAYMENT_CONFIRMING order whose hold is not CONFIRMING → refused
    const y = await confirmingWithOld(2);
    await fx.q(`UPDATE seat_holds SET status = 'ACTIVE' WHERE id = (SELECT id FROM seat_holds WHERE order_id = $1 ORDER BY id LIMIT 1)`, [y.orderId]);
    const yb = await full(y.orderId);
    expect(await settle(approved(y.old))).toMatchObject({ kind: "refused", reason: "INCONSISTENT_STATE" });
    expect(await full(y.orderId)).toEqual(yb);
  });
});

describe("TX2E Unit 3d — MID mismatch, unrecordable late approvals, in-flight payments of orders in review", () => {
  const byType = (xs: Row[] | null) => [...(xs ?? [])].sort((a, b) => String(a.type).localeCompare(String(b.type)));
  const caseRow = async (paymentId: string, type: string) => (await fx.q(`SELECT severity, status, dedupe_key, order_id, payment_id, detail FROM review_cases WHERE payment_id = $1 AND case_type = $2`, [paymentId, type]))[0];

  it("TX2E-29 unrecordable late approval (approvedAt unreadable) of a FAILED attempt on a PENDING order: payment untouched, order REVIEW_REQUIRED, READY attempt CANCELED, logs, case, ORDER_REVIEW_REQUIRED only — and Step 5 can no longer release or resell the seats", async () => {
    const o = await pending(2);
    const f = await failedPayment(o);
    const ready = await mkPayment(db, o.orderId, { requested_amount: o.total });
    const before = await full(o.orderId);
    const pb = await paymentRow(f.id);
    const bad = approved(f, { approvedAt: null, unmapped: [{ field: "approvedAt", reason: "invalid_format" }] });
    expect(await settle(bad, "WEBHOOK")).toMatchObject({ kind: "evidence_incomplete", protected: true, canceledReady: [ready.id], gaps: ["approvedAt:invalid_format"], reviewCase: { type: "APPROVAL_EVIDENCE_INCOMPLETE", created: true } });
    expect(await paymentRow(f.id)).toEqual(pb); // never SUCCEEDED (A-038 / A-042)
    const s = await full(o.orderId);
    expect(s).toMatchObject({ status: "REVIEW_REQUIRED", closed_at: null, holds: ["ACTIVE", "ACTIVE"], counted: 2, tickets: null });
    expect(s.payments.map((p: Row) => p.status)).toEqual(["FAILED", "CANCELED"]);
    expect(s.order_logs).toEqual([...before.order_logs, "PENDING>REVIEW_REQUIRED:WEBHOOK"]);
    expect(s.payment_logs).toEqual(["READY>CANCELED:WEBHOOK"]);
    expect(s.outbox).toEqual([...before.outbox, `ORDER_REVIEW_REQUIRED:${before.outbox.length + 1}`]); // no ORDER_PAYMENT_EXCESS
    expect(s.cases).toEqual([{ ...caseOf(o.orderId, f.id), type: "APPROVAL_EVIDENCE_INCOMPLETE" }]);
    expect((await caseRow(f.id, "APPROVAL_EVIDENCE_INCOMPLETE")).detail).toEqual({ gaps: ["approvedAt:invalid_format"], recorded: false, paymentStatus: "FAILED", orderStatus: "REVIEW_REQUIRED", orderProtected: true });
    // protection: long after hold_expires_at, Step 5 leaves the order alone and nobody else can take the seats
    await fx.makeDue(o.orderId, 60 * 60_000);
    expect(await expireOrder(fx.txDeps(), o.orderId)).toEqual({ kind: "not_pending", orderId: o.orderId, status: "REVIEW_REQUIRED" });
    while ((await runExpiryBatch(fx.txDeps(), 500)).scanned > 0);
    quiet();
    for (const seat of o.seats) await expect(fx.createFor(await fx.person(), o.w, [seat])).rejects.toMatchObject({ code: "SEAT_UNAVAILABLE" });
    await expect(cancelAs(o)).rejects.toMatchObject({ code: "PAYMENT_IN_PROGRESS" });
    expect(await full(o.orderId)).toMatchObject({ status: "REVIEW_REQUIRED", holds: ["ACTIVE", "ACTIVE"], counted: 2, tickets: null });
    // later, a requery with complete evidence records the approval (order already in review → ADDITIONAL_EXCESS)
    expect(await settle(approved(f), "PG_REQUERY")).toMatchObject({ kind: "settled", path: "ADDITIONAL_EXCESS" });
    expect(await paymentRow(f.id)).toMatchObject({ status: "SUCCEEDED", role: "EXCESS" });
    expect(byType((await full(o.orderId)).cases).map((c: Row) => c.type)).toEqual(["APPROVAL_EVIDENCE_INCOMPLETE", "EXCESS_PAYMENT"]);
  });

  it("TX2E-30 unrecordable approvals elsewhere write ONLY the case: CANCELED attempt of a PAID order, OTHER without raw label on an EXPIRED order, in-flight payment of a REVIEW_REQUIRED order", async () => {
    const paid = await paidOrder(1);
    const extra = await canceledPayment(paid);
    const e = await pending(1);
    const ef = await failedPayment(e);
    await fx.makeDue(e.orderId);
    await expireOrder(fx.txDeps(), e.orderId);
    const r = await confirmingWithOld(1);
    await fx.q(`UPDATE orders SET status = 'REVIEW_REQUIRED' WHERE id = $1`, [r.orderId]);
    const cur = await paymentRow(r.currentId);
    for (const [orderId, a, pid] of [
      [paid.orderId, approved(extra, { approvedAt: null }), extra.id],
      [e.orderId, approved(ef, { methodType: "DISALLOWED", methodRaw: null }), ef.id],
      [r.orderId, approved({ ...cur, provider_payment_id: r.currentKey }, { approvedAt: null }), r.currentId],
    ] as const) {
      const before = await full(orderId);
      const pb = await paymentRow(pid);
      const ob = await orderRow(orderId);
      expect(await settle(a)).toMatchObject({ kind: "evidence_incomplete", protected: false, canceledReady: [] });
      expect(await paymentRow(pid)).toEqual(pb);
      expect(await orderRow(orderId)).toEqual(ob);
      const s = await full(orderId);
      expect({ ...s, cases: undefined }).toEqual({ ...before, cases: undefined }); // no log, no outbox, no hold / seat / ticket change
      expect(s.cases.filter((c: Row) => c.payment === pid)).toEqual([{ ...caseOf(orderId, pid), type: "APPROVAL_EVIDENCE_INCOMPLETE" }]);
    }
  });

  it("TX2E-31 REVIEW_REQUIRED order + its UNKNOWN or CONFIRMING payment approved: SUCCEEDED/EXCESS; order row, holds, seats, tickets, quota, refunds and the other payments untouched; EXCESS_PAYMENT + one ORDER_PAYMENT_EXCESS (no ORDER_REVIEW_REQUIRED)", async () => {
    for (const unknown of [true, false]) {
      const r = await confirmingWithOld(2);
      if (unknown) {
        await fx.q(`UPDATE orders SET confirm_protected_until = clock_timestamp() - interval '1 millisecond' WHERE id = $1`, [r.orderId]);
        expect((await markConfirmUnknown(fx.txDeps(), r.orderId)).kind).toBe("unknown");
      }
      // an earlier late approval moved the order to review: here the older FAILED attempt
      expect(await settle(approved(r.old))).toMatchObject({ path: "ADDITIONAL_EXCESS" });
      await fx.q(`UPDATE orders SET status = 'REVIEW_REQUIRED' WHERE id = $1`, [r.orderId]); // the review decision for that approval
      const cur = await paymentRow(r.currentId);
      const before = await full(r.orderId);
      const ob = await orderRow(r.orderId);
      const oldRow = await paymentRow(r.old.id);
      const a = approved({ ...cur, provider_payment_id: r.currentKey });
      expect(await settle(a, "PG_REQUERY")).toMatchObject({ kind: "settled", path: "REVIEW_IN_FLIGHT", paymentId: r.currentId, canceledReady: [] });
      expectExcess(await paymentRow(r.currentId), a);
      expect(await orderRow(r.orderId)).toEqual(ob);
      expect(await paymentRow(r.old.id)).toEqual(oldRow);
      const s = await full(r.orderId);
      expectUntouched(before, s, r.currentId);
      expect(s).toMatchObject({ status: "REVIEW_REQUIRED", confirmed_payment_id: null, holds: ["CONFIRMING", "CONFIRMING"], counted: 2, tickets: null });
      expect(s.cases.filter((c: Row) => c.payment === r.currentId)).toEqual([caseOf(r.orderId, r.currentId)]);
      expect(s.payment_logs.at(-1)).toBe(`${unknown ? "UNKNOWN" : "CONFIRMING"}>SUCCEEDED:PG_REQUERY`);
      expect(await refundsOf(r.orderId)).toEqual([]);
    }
  });

  it("TX2E-32 MID mismatch on a late approval of a PENDING order: EXCESS, REVIEW_REQUIRED, holds protected, READY canceled, EXCESS_PAYMENT + MERCHANT_ID_MISMATCH (CRITICAL, reported mId only)", async () => {
    const o = await pending(2);
    const f = await failedPayment(o);
    const ready = await mkPayment(db, o.orderId, { requested_amount: o.total });
    const a = approved(f, { merchantId: "foreign_mid" });
    const r = await settle(a);
    expect(r).toMatchObject({ kind: "settled", path: "PENDING_REVIEW", canceledReady: [ready.id] });
    expectExcess(await paymentRow(f.id), a);
    const s = await full(o.orderId);
    expect(s).toMatchObject({ status: "REVIEW_REQUIRED", holds: ["ACTIVE", "ACTIVE"], tickets: null, counted: 2 });
    expect(byType(s.cases)).toEqual(byType([caseOf(o.orderId, f.id), { ...caseOf(o.orderId, f.id), type: "MERCHANT_ID_MISMATCH" }]));
    expect((await caseRow(f.id, "MERCHANT_ID_MISMATCH")).detail).toEqual({ reportedMerchantId: "foreign_mid", reason: "not_in_allowlist", path: "PENDING_REVIEW" });
    await fx.makeDue(o.orderId, 60 * 60_000);
    expect((await expireOrder(fx.txDeps(), o.orderId)).kind).toBe("not_pending");
    const [ev] = await fx.q(`SELECT payload FROM outbox_events WHERE aggregate_id = $1 AND event_type = 'ORDER_REVIEW_REQUIRED'`, [o.orderId]);
    expect([...ev.payload.caseTypes].sort()).toEqual(["EXCESS_PAYMENT", "MERCHANT_ID_MISMATCH"]);
  });

  it("TX2E-33 MID mismatch on settled / review orders (PAID, EXPIRED, REVIEW_REQUIRED): only the payment becomes EXCESS; both cases; order, tickets, seats, holds unchanged; no extra ticket", async () => {
    const paid = await paidOrder(1);
    const p1 = await failedPayment(paid);
    const e = await pending(1);
    const p2 = await failedPayment(e);
    await fx.makeDue(e.orderId);
    await expireOrder(fx.txDeps(), e.orderId);
    const rv = await reviewWithSecond(1);
    for (const [orderId, pay] of [
      [paid.orderId, p1],
      [e.orderId, p2],
      [rv.orderId, rv.f2],
    ] as const) {
      const before = await full(orderId);
      const ob = await orderRow(orderId);
      expect(await settle(approved(pay, { merchantId: "foreign_mid" }))).toMatchObject({ kind: "settled" });
      expect(await orderRow(orderId)).toEqual(ob);
      const s = await full(orderId);
      expectUntouched(before, s, pay.id);
      expect(s.cases.filter((c: Row) => c.payment === pay.id).map((c: Row) => c.type).sort()).toEqual(["EXCESS_PAYMENT", "MERCHANT_ID_MISMATCH"]);
    }
  });

  it("TX2E-34 repeated notifications (6 concurrent) of a REVIEW_IN_FLIGHT approval and of an unrecordable PENDING approval: one write each — one case, one log, one event", async () => {
    const r = await confirmingWithOld(1);
    await fx.q(`UPDATE orders SET status = 'REVIEW_REQUIRED' WHERE id = $1`, [r.orderId]);
    const cur = await paymentRow(r.currentId);
    const a = approved({ ...cur, provider_payment_id: r.currentKey });
    const before = await full(r.orderId);
    const res = await Promise.all(Array.from({ length: 6 }, (_, k) => settle(a, k % 2 ? "WEBHOOK" : "PG_REQUERY")));
    expect(res.filter((x) => x.kind === "settled")).toHaveLength(1);
    expect(res.filter((x) => x.kind === "already_applied")).toHaveLength(5);
    const s = await full(r.orderId);
    expect(s.outbox).toEqual([...before.outbox, `ORDER_PAYMENT_EXCESS:${before.outbox.length + 1}`]);
    expect(s.cases.filter((c: Row) => c.payment === r.currentId)).toHaveLength(1);

    const o = await pending(1);
    const f = await failedPayment(o);
    const bad = approved(f, { approvedAt: null });
    const ob = await full(o.orderId);
    const res2 = await Promise.all(Array.from({ length: 6 }, () => settle(bad)));
    expect(res2.filter((x) => x.kind === "evidence_incomplete" && x.protected)).toHaveLength(1);
    expect(res2.filter((x) => x.kind === "evidence_incomplete" && !x.protected)).toHaveLength(5); // the rest find the order already in review
    const s2 = await full(o.orderId);
    expect(s2.order_logs.filter((l: string | null) => l?.startsWith("PENDING>REVIEW_REQUIRED"))).toHaveLength(1);
    expect(s2.outbox).toEqual([...ob.outbox, `ORDER_REVIEW_REQUIRED:${ob.outbox.length + 1}`]);
    expect(s2.cases).toHaveLength(1);
  });

  it("TX2E-35 a failing case INSERT or outbox INSERT rolls back the protection (order, READY cancel, logs) and the in-flight EXCESS record; retries then succeed", async () => {
    quiet();
    for (const table of ["review_cases", "outbox_events"]) {
      const o = await pending(1);
      const f = await failedPayment(o);
      const ready = await mkPayment(db, o.orderId, { requested_amount: o.total });
      const before = await full(o.orderId);
      await withFailingInsert(table, async () => {
        await expect(settle(approved(f, { approvedAt: null }))).rejects.toThrow();
      });
      expect(await full(o.orderId)).toEqual(before);
      expect((await paymentRow(ready.id)).status).toBe("READY");
      expect(await settle(approved(f, { approvedAt: null }))).toMatchObject({ protected: true });

      const r = await confirmingWithOld(1);
      await fx.q(`UPDATE orders SET status = 'REVIEW_REQUIRED' WHERE id = $1`, [r.orderId]);
      const cur = await paymentRow(r.currentId);
      const rb = await full(r.orderId);
      await withFailingInsert(table, async () => {
        await expect(settle(approved({ ...cur, provider_payment_id: r.currentKey }))).rejects.toThrow();
      });
      expect(await full(r.orderId)).toEqual(rb);
      expect(await paymentRow(r.currentId)).toEqual(cur);
    }
  });

  it("TX2E-36 unrecordable late approval vs expireOrder on a due PENDING order, both arrival orders on the quota lock (two real connections) and truly concurrent: REVIEW_REQUIRED with holds ACTIVE, or EXPIRED with the case only — never a released seat AND a review order", async () => {
    quiet();
    const seen = new Set<string>();
    for (const mode of ["tx2-first", "expire-first", "concurrent", "concurrent"]) {
      const o = await pending(1);
      const f = await failedPayment(o);
      await fx.makeDue(o.orderId);
      const bad = approved(f, { approvedAt: null });
      let res: unknown[];
      if (mode === "concurrent") res = await Promise.all([settle(bad), expireOrder(fx.txDeps(), o.orderId)]);
      else {
        const release = await holdQuota(o);
        const first = mode === "tx2-first" ? settle(bad) : expireOrder(fx.txDeps(), o.orderId);
        await untilWaiters(1);
        const second = mode === "tx2-first" ? expireOrder(fx.txDeps(), o.orderId) : settle(bad);
        await untilWaiters(2);
        await release();
        res = await Promise.all([first, second]);
      }
      const s = await full(o.orderId);
      expect(s.cases).toEqual([{ ...caseOf(o.orderId, f.id), type: "APPROVAL_EVIDENCE_INCOMPLETE" }]);
      expect((await paymentRow(f.id)).status).toBe("FAILED");
      if (s.status === "REVIEW_REQUIRED") {
        expect(s).toMatchObject({ holds: ["ACTIVE"], counted: 1 });
        expect(res).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "evidence_incomplete", protected: true }), expect.objectContaining({ kind: "not_pending" })]));
      } else {
        expect(s).toMatchObject({ status: "EXPIRED", holds: ["EXPIRED"], counted: 0 });
        expect(res).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "evidence_incomplete", protected: false }), expect.objectContaining({ kind: "expired" })]));
      }
      if (mode === "tx2-first") expect(s.status).toBe("REVIEW_REQUIRED");
      if (mode === "expire-first") expect(s.status).toBe("EXPIRED");
      seen.add(s.status);
    }
    expect(seen).toEqual(new Set(["REVIEW_REQUIRED", "EXPIRED"]));
  });

  it("TX2E-37 DB last line of defence: SUCCEEDED without approved_at (A-038) and OTHER without the raw label (A-039) are refused by CHECK, whatever the code does", async () => {
    const o = await pending(1);
    const f = await failedPayment(o);
    await expect(db.query(`UPDATE payments SET status = 'SUCCEEDED', role = 'EXCESS', approved_amount = requested_amount WHERE id = $1`, [f.id])).rejects.toMatchObject({ code: "23514" });
    await expect(db.query(`UPDATE payments SET status = 'SUCCEEDED', role = 'EXCESS', approved_amount = requested_amount, approved_at = now(), method_type = 'OTHER' WHERE id = $1`, [f.id])).rejects.toMatchObject({ code: "23514" });
    await expect(db.query(`INSERT INTO review_cases (case_type, severity, status, dedupe_key) VALUES ('MERCHANT_ID_MISMATCH', 'CRITICAL', 'OPEN', $1)`, [`payment:${randomUUID()}`])).resolves.toBeDefined();
    await expect(db.query(`INSERT INTO review_cases (case_type, severity, status, dedupe_key) VALUES ('MERCHANT_ID_MISMATCHX', 'CRITICAL', 'OPEN', 'x')`)).rejects.toMatchObject({ code: "23514" });
    expect((await paymentRow(f.id)).status).toBe("FAILED");
  });
});
