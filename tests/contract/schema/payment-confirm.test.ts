import { paymentStartRateLimit } from "./helpers/fixtures";
import { RecoverableOutboxRepository } from "../../../src/server/outbox/failure-repository";
import { runOutboxBatch } from "../../../src/server/outbox/worker";
import type { SqlExecutor } from "../../../src/server/db/sql";
import { projectOrderEvent } from "../../../src/server/outbox/projection";
import { MockMirrorAdapter } from "../../../src/server/outbox/adapter";
/**
 * CF-01~CF-18 (Step 6 unit 5, DATABASE §11.6, API §4.7) — success return → Tx1 → PG confirm (Mock provider, fault
 * injection) → Tx2 sale / review / proven failure, or protected indeterminate state — against a REAL PostgreSQL 16
 * through the Step 5 booking runner. Orders and attempts come from the real createOrder and payment start.
 */
import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { PrismaClient } from "../../../src/generated/prisma/client";
import { runExpiryBatch } from "../../../src/server/booking/expiry-job";
import { idempotencyKeyHash } from "../../../src/server/booking/idempotency";
import { loadDbPoolConfig } from "../../../src/server/config/db-pool-config";
import { buildPgPoolConfig } from "../../../src/server/db/pg-adapter";
import { sha256Hex } from "../../../src/server/lib/crypto/hmac";
import { confirmIdempotencyKey, processSuccessReturn, type ConfirmFlowDeps } from "../../../src/server/payments/confirm-flow";
import { MockPaymentProvider, type MockAuthorization } from "../../../src/server/payments/providers/mock";
import { startPayment } from "../../../src/server/payments/start-payment";
import type { ApprovalPolicy } from "../../../src/server/payments/state-machine";
import { enterConfirm } from "../../../src/server/payments/tx1";
import { settleProvenFailure } from "../../../src/server/payments/tx2-failure";
import { applyApproval } from "../../../src/server/payments/tx2-sale";
import { markConfirmUnknown } from "../../../src/server/payments/tx3";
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
const realClock = { now: async () => new Date() };
// One simulated PG per file: its transaction ids (mock_tx_NNNNNN) must stay unique across tests sharing the DB.
const MOCK = new MockPaymentProvider("test", realClock);

interface Started {
  w: BookingWorld;
  p: BookingPerson;
  orderId: string;
  paymentId: string;
  ref: string;
  key: string;
  total: bigint;
  seats: string[];
  mock: MockPaymentProvider;
  deps: ConfirmFlowDeps;
}

/** A real order + a real READY attempt (payment start, Mock provider) + the buyer finishing the payment window. */
async function started(o: { w?: BookingWorld; p?: BookingPerson; offset?: number; seats?: number; method?: MockAuthorization["method"]; approvedAmountOverride?: bigint; policy?: ApprovalPolicy; authorize?: boolean } = {}): Promise<Started> {
  const w = o.w ?? await fx.world();
  const p = o.p ?? await fx.person();
  const seats = w.seats.slice(o.offset ?? 0, (o.offset ?? 0) + (o.seats ?? 2));
  const r = await fx.createFor(p, w, seats);
  const orderId = r.body.orderId as string;
  const st = await startPayment(
    { tx: fx.txDeps(), provider: "mock", clientKey: null, variantKey: null, rateLimit: paymentStartRateLimit, methods: { enabled: ["CARD", "TOSSPAY", "NAVERPAY"], cardCompanies: ["SHINHAN"] }, appOrigin: "http://localhost:3000" },
    { orderId, sessionTokenHash: sha256Hex(p.token), bindingHash: sha256Hex(p.binding), idempotencyKeyHash: idempotencyKeyHash(randomUUID()), method: { methodType: "CARD" } },
  );
  const mock = MOCK;
  const key = `pk_${randomUUID().replace(/-/g, "")}`;
  const total = BigInt(r.body.totalAmount as number);
  if (o.authorize !== false)
    await mock.control.authorize({
      providerPaymentId: key,
      merchantPaymentRef: st.body.checkout.orderId,
      amount: total,
      method: o.method ?? { methodType: "CARD", methodRaw: "카드", cardCompany: "SHINHAN" },
      approvedAmountOverride: o.approvedAmountOverride,
    });
  return { w, p, orderId, paymentId: st.body.paymentId, ref: st.body.checkout.orderId, key, total, seats, mock, deps: { tx: fx.txDeps(), provider: mock, policy: o.policy ?? POLICY } };
}
const ret = (c: Started, o: { key?: string; amount?: bigint; ref?: string } = {}) =>
  processSuccessReturn(c.deps, { provider: "MOCK", merchantPaymentRef: o.ref ?? c.ref, providerPaymentId: o.key ?? c.key, amount: o.amount ?? c.total });

async function state(orderId: string) {
  const [o] = await fx.q(
    `SELECT o.status, o.confirm_protected_until IS NOT NULL AS protected, o.hold_expires_at, o.confirmed_payment_id,
            (SELECT counted_seats FROM purchase_quotas q WHERE q.identity_subject_id = o.identity_subject_id AND q.show_session_id = o.show_session_id) AS counted,
            (SELECT json_agg(json_build_object('id', p.id, 'status', p.status, 'role', p.role, 'key', p.provider_payment_id, 'failure', p.failure_code, 'approved', p.approved_amount::text) ORDER BY p.created_at, p.id)
               FROM payments p WHERE p.order_id = o.id) AS payments,
            (SELECT array_agg(h.status ORDER BY h.session_seat_id) FROM seat_holds h WHERE h.order_id = o.id) AS holds,
            (SELECT array_agg(s.status ORDER BY s.id) FROM session_seats s JOIN order_items i ON i.session_seat_id = s.id WHERE i.order_id = o.id) AS seats,
            (SELECT count(*)::int FROM tickets t JOIN order_items i ON i.id = t.order_item_id WHERE i.order_id = o.id) AS tickets,
            (SELECT array_agg(e.event_type ORDER BY e.aggregate_version) FROM outbox_events e WHERE e.aggregate_id = o.id) AS outbox,
            (SELECT array_agg(rc.case_type ORDER BY rc.case_type) FROM review_cases rc WHERE rc.order_id = o.id) AS cases
       FROM orders o WHERE o.id = $1`,
    [orderId],
  );
  return o;
}
const pay = (s: Row, id: string) => (s.payments as Row[]).find((p) => p.id === id)!;

async function withFailingInsert<T>(table: string, body: () => Promise<T>): Promise<T> {
  const fn = `cf_fail_${randomUUID().replace(/-/g, "")}`;
  await fx.q(`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected failure'; END; $$`);
  await fx.q(`CREATE TRIGGER ${fn} BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION ${fn}()`);
  try {
    return await body();
  } finally {
    await fx.q(`DROP TRIGGER ${fn} ON ${table}`);
    await fx.q(`DROP FUNCTION ${fn}()`);
  }
}

describe("APPROVED → normal sale", () => {
  it("CF-01 success return sells: PRIMARY / PAID / SOLD / CONVERTED / tickets / ORDER_PAID; confirm once, DB amount, fixed key", async () => {
    const c = await started({ seats: 2 });
    const spy = vi.spyOn(c.mock, "confirm");
    const r = await ret(c);
    expect(r).toMatchObject({ kind: "approved", orderId: c.orderId, paymentId: c.paymentId, outcome: "sold" });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0]).toEqual({ providerPaymentId: c.key, merchantPaymentRef: c.ref, amount: c.total, idempotencyKey: confirmIdempotencyKey(c.paymentId) });
    const s = await state(c.orderId);
    expect(s).toMatchObject({ status: "PAID", confirmed_payment_id: c.paymentId, holds: ["CONVERTED", "CONVERTED"], seats: ["SOLD", "SOLD"], tickets: 2, counted: 2, cases: null });
    expect(pay(s, c.paymentId)).toMatchObject({ status: "SUCCEEDED", role: "PRIMARY", key: c.key, approved: String(c.total) });
    expect(s.outbox).toContain("ORDER_PAID");
    expect(c.mock.control.pgState(c.key)).toBe("DONE");
  });

  it("CF-02 a repeated return after the sale changes nothing and never calls the PG again", async () => {
    const c = await started();
    await ret(c);
    const before = await state(c.orderId);
    const spy = vi.spyOn(c.mock, "confirm");
    expect(await ret(c)).toMatchObject({ kind: "refused", reason: "PAYMENT_NOT_READY", orderId: c.orderId });
    expect(spy).not.toHaveBeenCalled();
    expect(await state(c.orderId)).toEqual(before);
  });

  it("CF-03 4 concurrent returns (separate connections): exactly one sale, one PRIMARY, n tickets; every confirm uses the same key", async () => {
    const c = await started({ seats: 2 });
    const spy = vi.spyOn(c.mock, "confirm");
    const seq0 = c.mock.control.txSeq;
    const rs = await Promise.all(Array.from({ length: 4 }, () => ret(c)));
    expect(rs.filter((r) => r.kind === "approved").length).toBeGreaterThanOrEqual(1);
    for (const call of spy.mock.calls) expect(call[0].idempotencyKey).toBe(confirmIdempotencyKey(c.paymentId));
    const s = await state(c.orderId);
    expect(s).toMatchObject({ status: "PAID", tickets: 2, holds: ["CONVERTED", "CONVERTED"] });
    expect((s.payments as Row[]).filter((p) => p.role === "PRIMARY")).toHaveLength(1);
    expect(c.mock.control.txSeq - seq0).toBe(1); // the PG approved once
  });
});

describe("APPROVED but not sellable → Unit 3c/3d review policies", () => {
  it("CF-04 approved amount ≠ order amount → EXCESS + REVIEW_REQUIRED + AMOUNT_MISMATCH; no ticket, seats protected", async () => {
    const c = await started({ approvedAmountOverride: BigInt(1) });
    expect(await ret(c)).toMatchObject({ kind: "approved", outcome: "review" });
    const s = await state(c.orderId);
    expect(s).toMatchObject({ status: "REVIEW_REQUIRED", tickets: 0, seats: ["AVAILABLE", "AVAILABLE"] });
    expect(pay(s, c.paymentId)).toMatchObject({ status: "SUCCEEDED", role: "EXCESS" });
    expect(s.cases).toContain("AMOUNT_MISMATCH");
  });
  it("CF-05 MID not in the allowlist → EXCESS + MERCHANT_ID_MISMATCH; approved method ≠ requested → EXCESS review", async () => {
    const m = await started({ policy: { ...POLICY, expectedMerchantIds: ["another_mid"] } });
    expect(await ret(m)).toMatchObject({ kind: "approved", outcome: "review" });
    const sm = await state(m.orderId);
    expect(sm.status).toBe("REVIEW_REQUIRED");
    expect(sm.cases).toContain("MERCHANT_ID_MISMATCH");
    const d = await started({ method: { methodType: "EASY_PAY", methodRaw: "간편결제", easyPayProvider: "TOSSPAY" } }); // requested CARD (M3)
    expect(await ret(d)).toMatchObject({ kind: "approved", outcome: "review" });
    const sd = await state(d.orderId);
    expect(sd.status).toBe("REVIEW_REQUIRED");
    expect(pay(sd, d.paymentId).role).toBe("EXCESS");
    expect(sd.tickets).toBe(0);
  });
});

describe("DECLINED → proven failure (planFailure)", () => {
  it("CF-06 decline with hold time left: FAILED + code, order PENDING, holds ACTIVE, deadline unchanged; a new attempt can start", async () => {
    const c = await started();
    c.mock.control.queueConfirm({ kind: "decline", code: "REJECT_CARD_PAYMENT" });
    const hold = (await state(c.orderId)).hold_expires_at;
    expect(await ret(c)).toMatchObject({ kind: "declined", orderStatus: "PENDING" });
    const s = await state(c.orderId);
    expect(s).toMatchObject({ status: "PENDING", protected: false, holds: ["ACTIVE", "ACTIVE"], seats: ["AVAILABLE", "AVAILABLE"], tickets: 0, counted: 2 });
    expect(s.hold_expires_at).toEqual(hold);
    expect(pay(s, c.paymentId)).toMatchObject({ status: "FAILED", failure: "REJECT_CARD_PAYMENT" });
    const again = await startPayment(
      { tx: fx.txDeps(), provider: "mock", clientKey: null, variantKey: null, rateLimit: paymentStartRateLimit, methods: { enabled: ["CARD"], cardCompanies: ["SHINHAN"] }, appOrigin: "http://localhost:3000" },
      { orderId: c.orderId, sessionTokenHash: sha256Hex(c.p.token), bindingHash: sha256Hex(c.p.binding), idempotencyKeyHash: idempotencyKeyHash(randomUUID()), method: { methodType: "CARD" } },
    );
    expect(again.status).toBe(201);
  });

  it("CF-07 decline after the hold deadline: FAILED, then Step 5 expiry → EXPIRED, holds EXPIRED, quota released", async () => {
    const c = await started();
    const t1 = await enterConfirm(fx.txDeps(), { provider: "MOCK", merchantPaymentRef: c.ref, providerPaymentId: c.key, amount: c.total });
    expect(t1.kind).toBe("confirming");
    await fx.q(`UPDATE orders SET hold_expires_at = now() - interval '1 second' WHERE id = $1`, [c.orderId]);
    c.mock.control.queueConfirm({ kind: "decline", code: "REJECT_CARD_PAYMENT" });
    expect(await ret(c)).toMatchObject({ kind: "declined", orderStatus: "EXPIRED" }); // duplicate return resumes the CONFIRMING attempt
    const s = await state(c.orderId);
    expect(s).toMatchObject({ status: "EXPIRED", holds: ["EXPIRED", "EXPIRED"], seats: ["AVAILABLE", "AVAILABLE"], counted: 0, tickets: 0 });
    expect(pay(s, c.paymentId).status).toBe("FAILED");
  });

  it("CF-08 the failure transaction refuses anything that is not proof, and the wrong payment key", async () => {
    const c = await started();
    await enterConfirm(fx.txDeps(), { provider: "MOCK", merchantPaymentRef: c.ref, providerPaymentId: c.key, amount: c.total });
    const before = await state(c.orderId);
    const f = (o: Partial<Parameters<typeof settleProvenFailure>[1]> = {}) =>
      settleProvenFailure(fx.txDeps(), { provider: "MOCK", merchantPaymentRef: c.ref, providerPaymentId: c.key, evidence: { kind: "PROVIDER_DECLINED", code: "X" }, source: "RETURN", ...o });
    expect(await f({ evidence: { kind: "PROVIDER_REPORTED", state: "AUTH_ONLY" } })).toMatchObject({ kind: "refused", reason: "NOT_EVIDENCE" });
    expect(await f({ evidence: { kind: "PROVIDER_REPORTED", state: "READY" } })).toMatchObject({ kind: "refused", reason: "NOT_EVIDENCE" });
    expect(await f({ providerPaymentId: "pk_someone_else" })).toMatchObject({ kind: "refused", reason: "WRONG_PAYMENT" });
    expect(await f({ provider: "TOSS" })).toMatchObject({ kind: "refused", reason: "PROVIDER_MISMATCH" });
    expect(await state(c.orderId)).toEqual(before);
    const d = await started(); // READY, never confirm-started
    expect(await settleProvenFailure(fx.txDeps(), { provider: "MOCK", merchantPaymentRef: d.ref, providerPaymentId: d.key, evidence: { kind: "PROVIDER_DECLINED", code: "X" }, source: "RETURN" })).toMatchObject({
      kind: "refused",
    });
    expect((await state(d.orderId)).status).toBe("PENDING");
  });
});

describe("INDETERMINATE → protected, never failed", () => {
  it.each(["transport_error", "timeout_unprocessed", "server_error", "processing", "rate_limited"] as const)(
    "CF-09 %s: payment CONFIRMING, order PAYMENT_CONFIRMING, holds CONFIRMING, no new attempt, expiry does not release",
    async (kind) => {
      quiet();
      const c = await started();
      c.mock.control.queueConfirm({ kind });
      expect(await ret(c)).toMatchObject({ kind: "indeterminate" });
      const s = await state(c.orderId);
      expect(s).toMatchObject({ status: "PAYMENT_CONFIRMING", protected: true, holds: ["CONFIRMING", "CONFIRMING"], tickets: 0 });
      expect(pay(s, c.paymentId)).toMatchObject({ status: "CONFIRMING", key: c.key, failure: null });
      await fx.q(`UPDATE orders SET hold_expires_at = now() - interval '1 second' WHERE id = $1`, [c.orderId]);
      await runExpiryBatch(fx.txDeps());
      expect((await state(c.orderId)).holds).toEqual(["CONFIRMING", "CONFIRMING"]);
      const again = await startPayment(
        { tx: fx.txDeps(), provider: "mock", clientKey: null, variantKey: null, rateLimit: paymentStartRateLimit, methods: { enabled: ["CARD"], cardCompanies: ["SHINHAN"] }, appOrigin: "http://localhost:3000" },
        { orderId: c.orderId, sessionTokenHash: sha256Hex(c.p.token), bindingHash: sha256Hex(c.p.binding), idempotencyKeyHash: idempotencyKeyHash(randomUUID()), method: { methodType: "CARD" } },
      ).catch((e) => e);
      expect(again.code).toBe("PAYMENT_IN_PROGRESS");
    },
  );

  it("CF-10 PG approved but the response was lost → protected; the next return (same key) receives the first answer and sells", async () => {
    quiet();
    const c = await started();
    const seq0 = c.mock.control.txSeq;
    c.mock.control.queueConfirm({ kind: "lost_response" });
    expect(await ret(c)).toMatchObject({ kind: "indeterminate", reason: "timeout" });
    expect(c.mock.control.pgState(c.key)).toBe("DONE");
    expect((await state(c.orderId)).status).toBe("PAYMENT_CONFIRMING");
    expect(await ret(c)).toMatchObject({ kind: "approved", outcome: "sold" });
    expect(await state(c.orderId)).toMatchObject({ status: "PAID", tickets: 2 });
    expect(c.mock.control.txSeq - seq0).toBe(1);
  });

  it("CF-11 process stopped after Tx1 (no confirm): protected; a return inside the protection resumes; after it, Tx3 → UNKNOWN, seats kept", async () => {
    quiet();
    const a = await started();
    expect((await enterConfirm(fx.txDeps(), { provider: "MOCK", merchantPaymentRef: a.ref, providerPaymentId: a.key, amount: a.total })).kind).toBe("confirming");
    expect(await ret(a)).toMatchObject({ kind: "approved", outcome: "sold" });

    const b = await started();
    await enterConfirm(fx.txDeps(), { provider: "MOCK", merchantPaymentRef: b.ref, providerPaymentId: b.key, amount: b.total });
    await fx.q(`UPDATE orders SET confirm_protected_until = now() - interval '1 second' WHERE id = $1`, [b.orderId]);
    const spy = vi.spyOn(b.mock, "confirm");
    expect(await ret(b)).toMatchObject({ kind: "refused", reason: "PAYMENT_NOT_READY" });
    expect(spy).not.toHaveBeenCalled();
    expect((await markConfirmUnknown(fx.txDeps(), b.orderId)).kind).toBe("unknown");
    const s = await state(b.orderId);
    expect(s).toMatchObject({ status: "PAYMENT_UNKNOWN", holds: ["CONFIRMING", "CONFIRMING"], tickets: 0 });
    expect(pay(s, b.paymentId).status).toBe("UNKNOWN");
  });

  it("CF-12 PG approved, then Tx2 failed (ticket insert): nothing partial, payment stays CONFIRMING; a later return sells", async () => {
    quiet();
    const c = await started();
    const r = await withFailingInsert("tickets", () => ret(c));
    expect(r).toMatchObject({ kind: "indeterminate", reason: "record_failed" });
    expect(c.mock.control.pgState(c.key)).toBe("DONE");
    const s = await state(c.orderId);
    expect(s).toMatchObject({ status: "PAYMENT_CONFIRMING", tickets: 0, holds: ["CONFIRMING", "CONFIRMING"], seats: ["AVAILABLE", "AVAILABLE"] });
    expect(s.outbox).not.toContain("ORDER_PAID");
    expect(pay(s, c.paymentId)).toMatchObject({ status: "CONFIRMING", role: null });
    expect(await ret(c)).toMatchObject({ kind: "approved", outcome: "sold" });
    expect(await state(c.orderId)).toMatchObject({ status: "PAID", tickets: 2 });
  });

  it("CF-13 no DB lock is held while the PG call runs", async () => {
    const c = await started();
    let release!: () => void;
    c.mock.control.queueConfirm({ kind: "delayed", release: new Promise<void>((r) => (release = r)) });
    const p = ret(c);
    const calls0 = c.mock.control.confirmCalls;
    for (let i = 0; i < 200 && c.mock.control.confirmCalls === calls0; i++) await new Promise((r) => setTimeout(r, 10));
    const probe = await db.pool.connect();
    try {
      await probe.query("BEGIN");
      await probe.query(`SELECT 1 FROM purchase_quotas WHERE identity_subject_id = $1 AND show_session_id = $2 FOR UPDATE NOWAIT`, [c.p.subjectId, c.w.sessionId]);
      await probe.query(`SELECT 1 FROM orders WHERE id = $1 FOR UPDATE NOWAIT`, [c.orderId]);
      await probe.query(`SELECT 1 FROM payments WHERE order_id = $1 FOR UPDATE NOWAIT`, [c.orderId]);
      await probe.query(`SELECT 1 FROM seat_holds WHERE order_id = $1 FOR UPDATE NOWAIT`, [c.orderId]);
    } finally {
      await probe.query("ROLLBACK");
      probe.release();
    }
    release();
    expect(await p).toMatchObject({ kind: "approved", outcome: "sold" });
  });
});

describe("forged / conflicting returns", () => {
  it("CF-14 browser amount tampered (A-055): nothing changes, the PG is not called; the genuine return still works", async () => {
    const c = await started();
    const before = await state(c.orderId);
    const spy = vi.spyOn(c.mock, "confirm");
    expect(await ret(c, { amount: BigInt(1000) })).toMatchObject({ kind: "refused", reason: "RETURN_AMOUNT_MISMATCH" });
    expect(spy).not.toHaveBeenCalled();
    expect(await state(c.orderId)).toEqual(before);
    expect(await ret(c)).toMatchObject({ kind: "approved", outcome: "sold" });
  });

  it("CF-15 another payment key for a CONFIRMING attempt is refused; a key already stored on another attempt is refused", async () => {
    quiet();
    const c = await started();
    c.mock.control.queueConfirm({ kind: "server_error" });
    await ret(c);
    const before = await state(c.orderId);
    const spy = vi.spyOn(c.mock, "confirm");
    expect((await ret(c, { key: "pk_attacker_key_000000" })).kind).toBe("refused");
    expect(spy).not.toHaveBeenCalled();
    expect(await state(c.orderId)).toEqual(before);
    const d = await started();
    expect(await ret(d, { key: c.key })).toMatchObject({ kind: "refused", reason: "PAYMENT_KEY_CONFLICT" });
    expect((await state(d.orderId)).status).toBe("PENDING");
  });

  it("CF-16 unknown merchant reference / malformed input: refused, nothing written, no PG call", async () => {
    const c = await started();
    const spy = vi.spyOn(c.mock, "confirm");
    expect(await ret(c, { ref: "nzp_doesNotExist00000000" })).toMatchObject({ kind: "refused", reason: "PAYMENT_NOT_FOUND" });
    expect(await ret(c, { ref: "x" })).toMatchObject({ kind: "refused", reason: "INVALID_INPUT" });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("late approval", () => {
  it("CF-17 a declined (FAILED) attempt later found approved → EXCESS + REVIEW_REQUIRED (unit 3b path, unchanged)", async () => {
    const c = await started();
    c.mock.control.queueConfirm({ kind: "decline", code: "REJECT_CARD_PAYMENT" });
    await ret(c);
    const approved = {
      providerPaymentId: c.key,
      merchantPaymentRef: c.ref,
      merchantId: "mock_mid",
      approvedAmount: c.total,
      currency: "KRW",
      approvedAt: new Date(),
      pgTransactionId: `late_${randomUUID()}`,
      methodType: "CARD" as const,
      methodRaw: "카드",
      cardCompany: "SHINHAN",
      easyPayProvider: null,
      unmapped: [],
    };
    expect(await applyApproval(fx.txDeps(), { provider: "MOCK", approved, source: "PG_REQUERY" }, POLICY)).toMatchObject({ kind: "settled", path: "PENDING_REVIEW" });
    const s = await state(c.orderId);
    expect(s).toMatchObject({ status: "REVIEW_REQUIRED", tickets: 0 });
    expect(pay(s, c.paymentId)).toMatchObject({ status: "SUCCEEDED", role: "EXCESS" });
    expect(s.cases).toContain("EXCESS_PAYMENT");
  });

  it("CF-18 decline and approval of the same attempt racing: the final state is one consistent outcome", async () => {
    quiet();
    const c = await started();
    await enterConfirm(fx.txDeps(), { provider: "MOCK", merchantPaymentRef: c.ref, providerPaymentId: c.key, amount: c.total });
    const approved = {
      providerPaymentId: c.key,
      merchantPaymentRef: c.ref,
      merchantId: "mock_mid",
      approvedAmount: c.total,
      currency: "KRW",
      approvedAt: new Date(),
      pgTransactionId: `race_${randomUUID()}`,
      methodType: "CARD" as const,
      methodRaw: "카드",
      cardCompany: "SHINHAN",
      easyPayProvider: null,
      unmapped: [],
    };
    const [a, f] = await Promise.all([
      applyApproval(fx.txDeps(), { provider: "MOCK", approved, source: "PG_REQUERY" }, POLICY),
      settleProvenFailure(fx.txDeps(), { provider: "MOCK", merchantPaymentRef: c.ref, providerPaymentId: c.key, evidence: { kind: "PROVIDER_DECLINED", code: "X" }, source: "RETURN" }),
    ]);
    const s = await state(c.orderId);
    if (f.kind === "failed") {
      // failure first; the approval then lands as a late EXCESS approval (seats protected, review)
      expect(a).toMatchObject({ kind: "settled" });
      expect(s.status).toBe("REVIEW_REQUIRED");
      expect(pay(s, c.paymentId).role).toBe("EXCESS");
    } else {
      expect(a).toMatchObject({ kind: "sold" });
      expect(f).toMatchObject({ kind: "refused", reason: "NOT_CONFIRM_STARTED" });
      expect(s).toMatchObject({ status: "PAID", tickets: 2 });
    }
  });
});


describe("Track F — persisted payment events to order mirror", () => {
  async function mirror(orderId: string, finalStatus: string) {
    const rows = await fx.q(
      `SELECT event_type, aggregate_version::text AS version, payload
         FROM outbox_events WHERE aggregate_type = 'ORDER' AND aggregate_id = $1
         ORDER BY aggregate_version`, [orderId],
    );
    expect(rows.length).toBeGreaterThan(1);
    expect(rows.map(r => r.version)).toEqual(rows.map((_, i) => String(i + 1)));
    expect(rows[0].event_type).toBe("ORDER_CREATED");
    const adapter = new MockMirrorAdapter();
    for (const row of rows) {
      const patch = projectOrderEvent(row.event_type, BigInt(row.version), row.payload);
      expect(Object.keys(row.payload).every(k => [
        "orderNumber", "status", "showSessionId", "seatCount", "totalAmount",
        "holdExpiresAt", "releasedSeats", "paidAt", "caseTypes", "excessAmount", "path",
      ].includes(k))).toBe(true);
      expect(await adapter.apply(patch)).toBe("APPLIED");
      expect(await adapter.apply(patch)).toBe("DUPLICATE");
    }
    const first = projectOrderEvent(rows[0].event_type, BigInt(rows[0].version), rows[0].payload);
    expect(await adapter.apply(first)).toBe("SUPERSEDED");
    expect(adapter.read(first.orderNumber)?.fields.status).toBe(finalStatus);
    return rows.map(r => r.event_type);
  }

  it("projects actual sale history and does not append on repeated return", async () => {
    const c = await started();
    await ret(c);
    await ret(c);
    expect(await mirror(c.orderId, "PAID")).toEqual(["ORDER_CREATED", "ORDER_PAID"]);
  });

  it("projects actual approval mismatch history without issuing tickets", async () => {
    const c = await started({ approvedAmountOverride: BigInt(1) });
    expect(await ret(c)).toMatchObject({ kind: "approved", outcome: "review" });
    expect(await mirror(c.orderId, "REVIEW_REQUIRED")).toEqual(["ORDER_CREATED", "ORDER_PAYMENT_EXCESS", "ORDER_REVIEW_REQUIRED"]);
    expect((await state(c.orderId)).tickets).toBe(0);
  });

  it("projects expiry after a proven decline and releases quota", async () => {
    const c = await started();
    await enterConfirm(fx.txDeps(), { provider: "MOCK", merchantPaymentRef: c.ref, providerPaymentId: c.key, amount: c.total });
    await fx.q("UPDATE orders SET hold_expires_at = now() - interval '1 second' WHERE id = $1", [c.orderId]);
    c.mock.control.queueConfirm({ kind: "decline", code: "REJECT_CARD_PAYMENT" });
    expect(await ret(c)).toMatchObject({ kind: "declined", orderStatus: "EXPIRED" });
    expect(await mirror(c.orderId, "EXPIRED")).toEqual(["ORDER_CREATED", "ORDER_EXPIRED"]);
    expect((await state(c.orderId)).counted).toBe(0);
  });

  it("projects a late approval after a declined attempt exactly once", async () => {
    const c = await started();
    c.mock.control.queueConfirm({ kind: "decline", code: "REJECT_CARD_PAYMENT" });
    await ret(c);
    const approved = {
      providerPaymentId: c.key, merchantPaymentRef: c.ref, merchantId: "mock_mid",
      approvedAmount: c.total, currency: "KRW", approvedAt: new Date(),
      pgTransactionId: `mirror_late_${randomUUID()}`, methodType: "CARD" as const,
      methodRaw: "카드", cardCompany: "SHINHAN", easyPayProvider: null, unmapped: [],
    };
    const input = { provider: "MOCK" as const, approved, source: "PG_REQUERY" as const };
    expect(await applyApproval(fx.txDeps(), input, POLICY)).toMatchObject({ kind: "settled", path: "PENDING_REVIEW" });
    await applyApproval(fx.txDeps(), input, POLICY);
    expect(await mirror(c.orderId, "REVIEW_REQUIRED")).toEqual(["ORDER_CREATED", "ORDER_PAYMENT_EXCESS", "ORDER_REVIEW_REQUIRED"]);
    expect((await state(c.orderId)).tickets).toBe(0);
  });

  it("projects recovery after a lost approval response without a duplicate sale", async () => {
    quiet();
    const c = await started();
    c.mock.control.queueConfirm({ kind: "lost_response" });
    expect(await ret(c)).toMatchObject({ kind: "indeterminate" });
    expect((await state(c.orderId)).outbox).toEqual(["ORDER_CREATED"]);
    expect(await ret(c)).toMatchObject({ kind: "approved", outcome: "sold" });
    expect(await mirror(c.orderId, "PAID")).toEqual(["ORDER_CREATED", "ORDER_PAID"]);
    expect((await state(c.orderId)).tickets).toBe(2);
  });

  it("does not publish a partial sale when the outbox insert itself fails", async () => {
    quiet();
    const c = await started();
    expect(await withFailingInsert("outbox_events", () => ret(c))).toMatchObject({ kind: "indeterminate", reason: "record_failed" });
    expect(await state(c.orderId)).toMatchObject({ status: "PAYMENT_CONFIRMING", tickets: 0, holds: ["CONFIRMING", "CONFIRMING"], outbox: ["ORDER_CREATED"] });
    expect(await ret(c)).toMatchObject({ kind: "approved", outcome: "sold" });
    expect(await mirror(c.orderId, "PAID")).toEqual(["ORDER_CREATED", "ORDER_PAID"]);
  });

  it("delivers actual normal-review events through the SQL worker in version order", async () => {
    const c = await started({ approvedAmountOverride: BigInt(1) });
    expect(await ret(c)).toMatchObject({ kind: "approved", outcome: "review" });
    const sql: SqlExecutor = async <T>(query: string, params: unknown[]) =>
      (await db.query(query, params)).rows as T[];
    const repo = new RecoverableOutboxRepository(sql, c.orderId);
    const adapter = new MockMirrorAdapter();
    const policy = { leaseMs: 60000, maxAttempts: 2, baseDelayMs: 60000, maxDelayMs: 120000 };
    expect(await runOutboxBatch(repo, adapter, policy, 10)).toEqual({
      claimed: 3, sent: 3, superseded: 0, retry: 0, dead: 0, lostLease: 0,
    });
    const rows = await fx.q(
      "SELECT status, payload, sent_at IS NOT NULL AS sent FROM outbox_events WHERE aggregate_id=$1 ORDER BY aggregate_version",
      [c.orderId],
    );
    expect(rows.map(r => r.status)).toEqual(["SENT", "SENT", "SENT"]);
    expect(rows.every(r => r.sent)).toBe(true);
    expect(adapter.read(rows[0].payload.orderNumber)).toMatchObject({
      version: BigInt(3), fields: { status: "REVIEW_REQUIRED", excessPath: "NORMAL_REVIEW" },
    });
    expect((await runOutboxBatch(repo, adapter, policy, 10)).claimed).toBe(0);
  });
});


it("never applies a confirm response bound to another checkout",async()=>{
 quiet();const a=await started(),b=await started();
 const approval=await b.mock.confirm({providerPaymentId:b.key,merchantPaymentRef:b.ref,amount:b.total,idempotencyKey:confirmIdempotencyKey(b.paymentId)});
 expect(approval.kind).toBe("APPROVED");
 const result=await processSuccessReturn({...a.deps,provider:{name:"MOCK",confirm:async()=>approval,getPaymentByKey:i=>a.mock.getPaymentByKey(i)}},{provider:"MOCK",merchantPaymentRef:a.ref,providerPaymentId:a.key,amount:a.total});
 expect(result).toMatchObject({kind:"indeterminate",reason:"approval_binding_mismatch"});
 expect(await state(a.orderId)).toMatchObject({status:"PAYMENT_CONFIRMING",tickets:0});
 expect(await state(b.orderId)).toMatchObject({status:"PENDING",tickets:0});
});

it("same identity can pay for ten seats twice in the same session", async () => {
  const w = await fx.world({prices:Array.from({length:20},()=>100000)});
  const p = await fx.person();
  const first = await started({w,p,seats:10});
  expect(await ret(first)).toMatchObject({kind:"approved",outcome:"sold"});
  const second = await started({w,p,seats:10,offset:10});
  expect(await ret(second)).toMatchObject({kind:"approved",outcome:"sold"});
  expect(await state(first.orderId)).toMatchObject({status:"PAID",counted:20,tickets:10,seats:Array(10).fill("SOLD")});
  expect(await state(second.orderId)).toMatchObject({status:"PAID",counted:20,tickets:10,seats:Array(10).fill("SOLD")});
  expect(await fx.q("SELECT seat_limit,counted_seats FROM purchase_quotas WHERE identity_subject_id=$1 AND show_session_id=$2",[p.subjectId,w.sessionId])).toEqual([{seat_limit:null,counted_seats:20}]);
});
