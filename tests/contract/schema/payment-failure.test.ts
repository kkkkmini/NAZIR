/**
 * PFAIL-01~08 (Step 6 1차-A) — applyPaymentFailure against a REAL PostgreSQL through the Prisma adapter and the Step 5
 * runner. Orders go through the real createOrder → Tx1 (→ Tx3); Step 5 expiry / cancel run for real.
 */
import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { PrismaClient } from "../../../src/generated/prisma/client";
import { runExpiryBatch } from "../../../src/server/booking/expiry-job";
import { loadDbPoolConfig } from "../../../src/server/config/db-pool-config";
import { buildPgPoolConfig } from "../../../src/server/db/pg-adapter";
import { enterConfirm } from "../../../src/server/payments/tx1";
import { applyPaymentFailure } from "../../../src/server/payments/tx-failure";
import { markConfirmUnknown } from "../../../src/server/payments/tx3";
import { bookingFixtures } from "./helpers/booking";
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
const key = () => `pk_${randomUUID().replace(/-/g, "")}`;

async function confirming(seats = 1, o: { unknown?: boolean } = {}) {
  const w = await fx.world();
  const p = await fx.person();
  const r = await fx.createFor(p, w, w.seats.slice(0, seats));
  const orderId = r.body.orderId as string;
  const total = BigInt(r.body.totalAmount as number);
  const pay = await mkPayment(db, orderId, { requested_amount: total });
  const k = key();
  expect((await enterConfirm(fx.txDeps(), { provider: "MOCK", merchantPaymentRef: pay.merchant_payment_ref as string, providerPaymentId: k, amount: total })).kind).toBe("confirming");
  if (o.unknown) {
    await fx.q(`UPDATE orders SET confirm_protected_until = clock_timestamp() - interval '1 millisecond' WHERE id = $1`, [orderId]);
    expect((await markConfirmUnknown(fx.txDeps(), orderId)).kind).toBe("unknown");
  }
  return { orderId, total, paymentId: pay.id as string, ref: pay.merchant_payment_ref as string };
}

async function state(orderId: string) {
  const [o] = await fx.q(
    `SELECT o.status, o.closed_at, o.confirm_protected_until,
            (SELECT counted_seats FROM purchase_quotas q WHERE q.identity_subject_id = o.identity_subject_id AND q.show_session_id = o.show_session_id) AS counted,
            (SELECT json_agg(json_build_object('status', p.status, 'code', p.failure_code, 'failed', p.failed_at IS NOT NULL) ORDER BY p.created_at) FROM payments p WHERE p.order_id = o.id) AS payments,
            (SELECT array_agg(h.status ORDER BY h.id) FROM seat_holds h WHERE h.order_id = o.id) AS holds,
            (SELECT array_agg(s.status ORDER BY s.id) FROM session_seats s JOIN order_items i ON i.session_seat_id = s.id WHERE i.order_id = o.id) AS seats,
            (SELECT array_agg(l.from_status || '>' || l.to_status || ':' || l.source ORDER BY l.created_at, l.id) FROM order_status_logs l WHERE l.order_id = o.id) AS order_logs,
            (SELECT array_agg(e.event_type ORDER BY e.aggregate_version) FROM outbox_events e WHERE e.aggregate_id = o.id) AS outbox,
            (SELECT count(*)::int FROM review_cases r WHERE r.order_id = o.id) AS cases
       FROM orders o WHERE o.id = $1`,
    [orderId],
  );
  return o;
}

const DECLINED = { kind: "PROVIDER_DECLINED", code: "REJECT_CARD_PAYMENT" } as const;

describe("applyPaymentFailure", () => {
  it("PFAIL-01 DECLINED with hold time left: payment FAILED, order PENDING (protection cleared), holds ACTIVE, quota unchanged, no outbox", async () => {
    const c = await confirming(2);
    const before = await state(c.orderId);
    const r = await applyPaymentFailure(fx.txDeps(), { paymentId: c.paymentId, evidence: DECLINED, source: "RETURN" });
    expect(r).toMatchObject({ kind: "failed", orderStatus: "PENDING", releasedSeats: 0 });
    const s = await state(c.orderId);
    expect(s).toMatchObject({ status: "PENDING", confirm_protected_until: null, closed_at: null, counted: before.counted, holds: ["ACTIVE", "ACTIVE"], seats: ["AVAILABLE", "AVAILABLE"], cases: 0 });
    expect(s.payments).toEqual([{ status: "FAILED", code: "DECLINED:REJECT_CARD_PAYMENT", failed: true }]);
    expect(s.order_logs.at(-1)).toBe("PAYMENT_CONFIRMING>PENDING:RETURN");
    expect(s.outbox).toEqual(before.outbox);
  });

  it("PFAIL-02 after PFAIL-01 the buyer can start a new attempt and Tx1 accepts it (the in-flight slot is free)", async () => {
    const c = await confirming(1);
    await applyPaymentFailure(fx.txDeps(), { paymentId: c.paymentId, evidence: DECLINED, source: "RETURN" });
    const next = await mkPayment(db, c.orderId, { requested_amount: c.total });
    expect((await enterConfirm(fx.txDeps(), { provider: "MOCK", merchantPaymentRef: next.merchant_payment_ref as string, providerPaymentId: key(), amount: c.total })).kind).toBe("confirming");
  });

  it("PFAIL-03 REPORTED EXPIRED on an UNKNOWN payment after the hold time: order EXPIRED (closed_at), holds EXPIRED, quota released, ORDER_EXPIRED — like Step 5 expireOrder", async () => {
    const c = await confirming(2, { unknown: true });
    const before = await state(c.orderId);
    await fx.q(`UPDATE orders SET hold_expires_at = clock_timestamp() - interval '1 millisecond' WHERE id = $1`, [c.orderId]);
    const r = await applyPaymentFailure(fx.txDeps(), { paymentId: c.paymentId, evidence: { kind: "PROVIDER_REPORTED", state: "EXPIRED" }, source: "PG_REQUERY" });
    expect(r).toMatchObject({ kind: "failed", orderStatus: "EXPIRED", releasedSeats: 2 });
    const s = await state(c.orderId);
    expect(s).toMatchObject({ status: "EXPIRED", counted: before.counted - 2, holds: ["EXPIRED", "EXPIRED"], seats: ["AVAILABLE", "AVAILABLE"] });
    expect(s.closed_at).not.toBeNull();
    expect(s.payments[0]).toMatchObject({ status: "FAILED", code: "REPORTED:EXPIRED" });
    expect(s.outbox.at(-1)).toBe("ORDER_EXPIRED");
    expect(s.order_logs.at(-1)).toBe("PAYMENT_UNKNOWN>EXPIRED:PG_REQUERY");
  });

  it("PFAIL-04 not evidence (REPORTED READY / CANCELED / AUTH_ONLY) and admin evidence are refused — nothing written", async () => {
    const c = await confirming(1, { unknown: true });
    const before = await state(c.orderId);
    for (const st of ["READY", "CANCELED", "AUTH_ONLY"] as const)
      expect(await applyPaymentFailure(fx.txDeps(), { paymentId: c.paymentId, evidence: { kind: "PROVIDER_REPORTED", state: st }, source: "PG_REQUERY" })).toMatchObject({
        kind: "refused",
        reason: "NOT_EVIDENCE",
      });
    expect(await applyPaymentFailure(fx.txDeps(), { paymentId: c.paymentId, evidence: { kind: "ADMIN_EVIDENCE" }, source: "PG_REQUERY" })).toMatchObject({ kind: "refused", reason: "POLICY_UNDECIDED" });
    expect(await state(c.orderId)).toEqual(before);
  });

  it("PFAIL-05 idempotent: a second failure (or a failure of a READY / unknown payment) writes nothing", async () => {
    const c = await confirming(1);
    expect((await applyPaymentFailure(fx.txDeps(), { paymentId: c.paymentId, evidence: DECLINED, source: "RETURN" })).kind).toBe("failed");
    const after = await state(c.orderId);
    expect(await applyPaymentFailure(fx.txDeps(), { paymentId: c.paymentId, evidence: DECLINED, source: "RETURN" })).toMatchObject({ kind: "refused", reason: "NOT_CONFIRM_STARTED" });
    expect(await state(c.orderId)).toEqual(after);
    expect(await applyPaymentFailure(fx.txDeps(), { paymentId: randomUUID(), evidence: DECLINED, source: "RETURN" })).toMatchObject({ kind: "not_found" });
    expect(await applyPaymentFailure(fx.txDeps(), { paymentId: "not-a-uuid", evidence: DECLINED, source: "RETURN" })).toMatchObject({ kind: "not_found" });
  });

  it("PFAIL-06 concurrent failures of the same payment: exactly one applies", async () => {
    const c = await confirming(1);
    const rs = await Promise.all(Array.from({ length: 6 }, () => applyPaymentFailure(fx.txDeps(), { paymentId: c.paymentId, evidence: DECLINED, source: "RETURN" })));
    expect(rs.filter((r) => r.kind === "failed")).toHaveLength(1);
    expect((await state(c.orderId)).payments).toHaveLength(1);
  });

  it("PFAIL-07 the Step 5 expiry job never ends a confirm-started order; after failure with time left it waits for hold_expires_at, then expires it normally", async () => {
    const c = await confirming(1, { unknown: true });
    await runExpiryBatch(fx.txDeps(), 500);
    expect((await state(c.orderId)).status).toBe("PAYMENT_UNKNOWN");
    await applyPaymentFailure(fx.txDeps(), { paymentId: c.paymentId, evidence: DECLINED, source: "PG_REQUERY" });
    expect((await state(c.orderId)).status).toBe("PENDING");
    await fx.q(`UPDATE orders SET hold_expires_at = clock_timestamp() - interval '1 millisecond' WHERE id = $1`, [c.orderId]);
    await runExpiryBatch(fx.txDeps(), 500);
    expect(await state(c.orderId)).toMatchObject({ status: "EXPIRED", holds: ["EXPIRED"] });
  });

  it("PFAIL-08 no failure code from an untrusted shape: a malformed decline code is stored as the fixed token DECLINED", async () => {
    const c = await confirming(1);
    await applyPaymentFailure(fx.txDeps(), { paymentId: c.paymentId, evidence: { kind: "PROVIDER_DECLINED", code: "bad code <script>" }, source: "RETURN" });
    expect((await state(c.orderId)).payments[0]).toMatchObject({ status: "FAILED", code: "DECLINED" });
  });
});
