/**
 * LA-01~LA-08 (Step 6 unit 2.1, DECISIONS A-056 / H1) — a late approval of a FAILED payment on a PENDING order,
 * against a REAL PostgreSQL 16 with the REAL Step 5 code (createOrder, expireOrder, runExpiryBatch, cancelOrder).
 *
 * The H1 decision comes from the pure state machine (decideApproval) fed with rows read from the database. The test
 * then commits exactly that plan with plain SQL in ONE transaction — a stand-in for the Tx2 writer, which is a later
 * unit — and checks that (a) the database accepts the resulting state, (b) the approval evidence is immutable and
 * (c) Step 5 never releases or re-sells the protected seats and never issues a ticket.
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { PrismaClient } from "../../../src/generated/prisma/client";
import { runExpiryBatch } from "../../../src/server/booking/expiry-job";
import { cancelOrder, expireOrder } from "../../../src/server/booking/order-lifecycle";
import { loadDbPoolConfig } from "../../../src/server/config/db-pool-config";
import { buildPgPoolConfig } from "../../../src/server/db/pg-adapter";
import { sha256Hex } from "../../../src/server/lib/crypto/hmac";
import type { NormalizedApprovedPayment } from "../../../src/server/payments/providers/types";
import { decideApproval, type HoldSnapshot, type OrderSnapshot, type PaymentSnapshot, type ReviewPlan } from "../../../src/server/payments/state-machine";
import { bookingFixtures, type BookingPerson } from "./helpers/booking";
import { mkPayment } from "./helpers/fixtures";
import { cloneTestDb, destroyTestDb, resolveTestServer, type TestDb } from "./helpers/pg";

const server = resolveTestServer();
let db: TestDb;
let prisma: PrismaClient;
let fx: ReturnType<typeof bookingFixtures>;
beforeAll(async () => {
  db = await cloneTestDb(server, inject("templateDb"));
  prisma = new PrismaClient({ adapter: new PrismaPg(buildPgPoolConfig(db.url, "DATABASE_URL", { ...loadDbPoolConfig({}, "test"), poolMax: 10 })) });
  fx = bookingFixtures(db, () => prisma);
});
afterAll(async () => {
  await prisma.$disconnect();
  await destroyTestDb(db);
});
afterEach(() => vi.restoreAllMocks());

type Row = Record<string, unknown>;

async function snapshot(orderId: string) {
  const [o] = await fx.q(`SELECT id, status, total_amount, hold_expires_at, confirm_protected_until, confirmed_payment_id FROM orders WHERE id = $1`, [orderId]);
  const ps = await fx.q(`SELECT id, status, role, merchant_payment_ref, provider_payment_id, requested_amount, requested_method_type FROM payments WHERE order_id = $1 ORDER BY created_at`, [orderId]);
  const hs = await fx.q(`SELECT id, order_item_id, session_seat_id, status FROM seat_holds WHERE order_id = $1 ORDER BY session_seat_id`, [orderId]);
  const order: OrderSnapshot = {
    id: o.id as string,
    status: o.status as OrderSnapshot["status"],
    totalAmount: BigInt(o.total_amount as string),
    holdExpiresAt: o.hold_expires_at as Date,
    confirmProtectedUntil: (o.confirm_protected_until as Date | null) ?? null,
    confirmedPaymentId: (o.confirmed_payment_id as string | null) ?? null,
  };
  const payments: PaymentSnapshot[] = ps.map((p: Row) => ({
    id: p.id as string,
    status: p.status as PaymentSnapshot["status"],
    role: (p.role as PaymentSnapshot["role"]) ?? null,
    merchantPaymentRef: p.merchant_payment_ref as string,
    providerPaymentId: (p.provider_payment_id as string | null) ?? null,
    requestedAmount: BigInt(p.requested_amount as string),
    requestedMethodType: p.requested_method_type as "CARD" | "EASY_PAY",
  }));
  const holds: HoldSnapshot[] = hs.map((h: Row) => ({ id: h.id as string, orderItemId: h.order_item_id as string, sessionSeatId: h.session_seat_id as string, status: h.status as HoldSnapshot["status"] }));
  return { order, payments, holds };
}

/** Commits a ReviewPlan in ONE transaction (stand-in for the Tx2 writer). The approval is ONE UPDATE (A-042). */
async function commitReviewPlan(plan: ReviewPlan): Promise<void> {
  const c = await db["pool"].connect();
  try {
    await c.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    const a = plan.approvalColumns;
    const r = await c.query(
      `UPDATE payments SET status = 'SUCCEEDED', role = $2, approved_amount = $3, approved_at = $4, pg_transaction_id = $5,
              provider_payment_id = $6, method_type = $7, provider_method_raw = $8, card_company = $9, easy_pay_provider = $10, updated_at = now()
        WHERE id = $1 AND status = $11`,
      [plan.payment.id, plan.payment.role, a.approved_amount, a.approved_at, a.pg_transaction_id, a.provider_payment_id, a.method_type, a.provider_method_raw, a.card_company, a.easy_pay_provider, plan.payment.from],
    );
    if (r.rowCount !== 1) throw new Error("payment row not in the expected state");
    for (const id of plan.cancelReady) await c.query(`UPDATE payments SET status = 'CANCELED', canceled_at = now(), updated_at = now() WHERE id = $1 AND status = 'READY'`, [id]);
    if (plan.order) {
      const o = await c.query(`UPDATE orders SET status = $2, updated_at = now() WHERE id = $1 AND status = $3`, [plan.order.id, plan.order.to, plan.order.from]);
      if (o.rowCount !== 1) throw new Error("order row not in the expected state");
    }
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}

const approvalFor = (ref: string, key: string, total: bigint): NormalizedApprovedPayment => ({
  providerPaymentId: key,
  merchantPaymentRef: ref,
  merchantId: "test_mid",
  approvedAmount: total,
  currency: "KRW",
  approvedAt: new Date(),
  pgTransactionId: `txn_${key}`,
  methodType: "CARD",
  methodRaw: "카드",
  cardCompany: "SHINHAN",
  easyPayProvider: null,
  unmapped: [],
});
const POLICY = { allowList: { card: true, cardCompanies: ["SHINHAN"], easyPayProviders: ["TOSSPAY"] }, expectedMerchantIds: ["test_mid"] };

/** PENDING order (2 seats) whose first payment FAILED after confirm, then approved late → H1 committed. */
async function lateApprovedOrder(o: { readyAfterFailure?: boolean } = {}) {
  const w = await fx.world();
  const owner = await fx.person();
  const created = await fx.createFor(owner, w, w.seats.slice(0, 2));
  const orderId = created.body.orderId as string;
  const total = BigInt(created.body.totalAmount as number);
  const key = `pk_${orderId.slice(0, 8)}`;
  const failed = await mkPayment(db, orderId, { status: "FAILED", requested_amount: total, provider_payment_id: key, failed_at: new Date() });
  const ready = o.readyAfterFailure ? await mkPayment(db, orderId, { status: "READY", requested_amount: total }) : null;
  const s = await snapshot(orderId);
  const plan = decideApproval(s.order, s.payments.find((p) => p.id === failed.id)!, s.payments, s.holds, [], approvalFor(failed.merchant_payment_ref as string, key, total), POLICY);
  expect(plan).toMatchObject({ kind: "REVIEW", order: { from: "PENDING", to: "REVIEW_REQUIRED" }, payment: { role: "EXCESS" } });
  await commitReviewPlan(plan as ReviewPlan);
  return { w, owner, orderId, total, failedId: failed.id as string, readyId: ready?.id as string | undefined, seats: w.seats.slice(0, 2) };
}

const cancelAs = (p: BookingPerson, orderId: string) => cancelOrder(fx.txDeps(), orderId, { tokenHash: sha256Hex(p.token), bindingHash: sha256Hex(p.binding) });

describe("LA late approval of a FAILED payment (A-056)", () => {
  it("LA-01 the database accepts the H1 state: payment SUCCEEDED/EXCESS with evidence, order REVIEW_REQUIRED, holds ACTIVE, quota unchanged", async () => {
    const t = await lateApprovedOrder();
    const [p] = await fx.q(`SELECT status, role, approved_amount, approved_at IS NOT NULL AS at, pg_transaction_id, provider_payment_id, method_type, provider_method_raw FROM payments WHERE id = $1`, [t.failedId]);
    expect(p).toMatchObject({ status: "SUCCEEDED", role: "EXCESS", approved_amount: String(t.total), at: true, method_type: "CARD", provider_method_raw: "카드" });
    expect(await fx.state(t.orderId)).toMatchObject({ status: "REVIEW_REQUIRED", holds: ["ACTIVE", "ACTIVE"], counted: 2 });
  });

  it("LA-02 approval evidence is immutable once recorded (A-042)", async () => {
    const t = await lateApprovedOrder();
    await expect(db.query(`UPDATE payments SET approved_amount = 1 WHERE id = $1`, [t.failedId])).rejects.toMatchObject({ code: "23001" });
    // a downgrade that also clears the role passes the CHECKs and is stopped by the evidence trigger itself
    await expect(db.query(`UPDATE payments SET status = 'FAILED', role = NULL WHERE id = $1`, [t.failedId])).rejects.toMatchObject({ code: "23001" });
    await expect(db.query(`UPDATE payments SET status = 'FAILED' WHERE id = $1`, [t.failedId])).rejects.toMatchObject({ code: "23514" });
    const [p] = await fx.q(`SELECT status, role, approved_amount FROM payments WHERE id = $1`, [t.failedId]);
    expect(p).toEqual({ status: "SUCCEEDED", role: "EXCESS", approved_amount: String(t.total) });
  });

  it("LA-03 Step 5 expireOrder leaves the order and its holds alone, even long after hold_expires_at", async () => {
    const t = await lateApprovedOrder();
    await fx.makeDue(t.orderId, 60 * 60_000);
    expect(await expireOrder(fx.txDeps(), t.orderId)).toEqual({ kind: "not_pending", orderId: t.orderId, status: "REVIEW_REQUIRED" });
    while ((await runExpiryBatch(fx.txDeps(), 500)).scanned > 0);
    expect(await fx.state(t.orderId)).toMatchObject({ status: "REVIEW_REQUIRED", holds: ["ACTIVE", "ACTIVE"], counted: 2 });
  });

  it("LA-04 another buyer cannot take the protected seats (after expiry too): SEAT_UNAVAILABLE", async () => {
    const t = await lateApprovedOrder();
    await fx.makeDue(t.orderId, 60 * 60_000);
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const seat of t.seats) await expect(fx.createFor(await fx.person(), t.w, [seat])).rejects.toMatchObject({ code: "SEAT_UNAVAILABLE" });
    expect(await fx.state(t.orderId)).toMatchObject({ status: "REVIEW_REQUIRED", holds: ["ACTIVE", "ACTIVE"] });
  });

  it("LA-05 the owner cannot cancel through Step 5 cancelOrder: PAYMENT_IN_PROGRESS, nothing written", async () => {
    const t = await lateApprovedOrder();
    await expect(cancelAs(t.owner, t.orderId)).rejects.toMatchObject({ code: "PAYMENT_IN_PROGRESS" });
    expect(await fx.state(t.orderId)).toMatchObject({ status: "REVIEW_REQUIRED", holds: ["ACTIVE", "ACTIVE"], counted: 2 });
  });

  it("LA-06 no ticket is issued and no seat becomes SOLD", async () => {
    const t = await lateApprovedOrder();
    const [n] = await fx.q(`SELECT count(*)::int AS n FROM tickets t JOIN order_items i ON i.id = t.order_item_id WHERE i.order_id = $1`, [t.orderId]);
    expect(n.n).toBe(0);
    const [s] = await fx.q(`SELECT array_agg(DISTINCT status) AS st FROM session_seats WHERE id = ANY($1::uuid[])`, [t.seats]);
    expect(s.st).toEqual(["AVAILABLE"]);
  });

  it("LA-07 a READY attempt opened after the failure is canceled in the same transaction; the in-flight slot is free", async () => {
    const t = await lateApprovedOrder({ readyAfterFailure: true });
    const rows = await fx.q(`SELECT id, status FROM payments WHERE order_id = $1 ORDER BY created_at`, [t.orderId]);
    expect(rows.map((r: Row) => r.status)).toEqual(["SUCCEEDED", "CANCELED"]);
  });

  it("LA-08 seeing the same approval again changes nothing (decideApproval → ALREADY_APPLIED)", async () => {
    const t = await lateApprovedOrder();
    const s = await snapshot(t.orderId);
    const p = s.payments.find((x) => x.id === t.failedId)!;
    const again = decideApproval(s.order, p, s.payments, s.holds, [], approvalFor(p.merchantPaymentRef, p.providerPaymentId!, t.total), POLICY);
    expect(again).toMatchObject({ kind: "REFUSE", reason: "ALREADY_APPLIED" });
  });
});
