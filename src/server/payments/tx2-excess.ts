/**
 * Tx2 — EXCESS settlement (Step 6 unit 3b, DECISIONS A-004 / A-056 and its separate CANCELED decision, DATABASE §11.7,
 * §12.1, §12.2). Records a REAL provider approval that can no longer confirm a sale:
 *
 *   path           order before                payment        writes (one transaction)
 *   PENDING_REVIEW PENDING                     FAILED/CANCELED payment → SUCCEEDED/EXCESS, order → REVIEW_REQUIRED, other
 *                                                             READY attempts → CANCELED; holds untouched (protected)
 *   PAID_EXTRA     PAID (another PRIMARY)      FAILED/CANCELED payment → SUCCEEDED/EXCESS; order, PRIMARY payment, tickets,
 *                                                             holds untouched (TEST PAY-16)
 *   CLOSED_ORDER   EXPIRED / CANCELED          FAILED/CANCELED payment → SUCCEEDED/EXCESS; order and holds untouched
 *   ADDITIONAL_EXCESS REVIEW_REQUIRED / PAYMENT_CONFIRMING / PAYMENT_UNKNOWN / UNFULFILLED / REFUNDED (2026-11-28):
 *                                              FAILED/CANCELED payment → SUCCEEDED/EXCESS; the order (status and times),
 *                                              its other payments (PRIMARY, CONFIRMING, UNKNOWN), tickets, seats, holds,
 *                                              quota and refunds are untouched — e.g. the second late approval of an order
 *                                              that the first one already moved to REVIEW_REQUIRED
 *   REVIEW_IN_FLIGHT REVIEW_REQUIRED + the payment itself CONFIRMING / UNKNOWN (Unit 3d): payment → SUCCEEDED/EXCESS;
 *                                              order, confirmed payment, other payments, seats, holds, tickets, quota,
 *                                              refunds untouched
 *   + every path:  review_cases(EXCESS_PAYMENT, CRITICAL, OPEN, dedupe_key = payment:<paymentId>, order_id, payment_id),
 *                  + MERCHANT_ID_MISMATCH when the reported mId is not in the allowlist (Unit 3d),
 *                  + APPROVAL_EVIDENCE_INCOMPLETE when the evidence has gaps (H3 / M4),
 *                  payment / order status logs, outbox ORDER_PAYMENT_EXCESS (+ ORDER_REVIEW_REQUIRED when the order moved).
 *                  No seat, ticket or quota write.
 *   evidence that cannot be recorded at all (no approvedAt, OTHER without raw label; H3 / Unit 3d): never SUCCEEDED.
 *                  FAILED/CANCELED payment of a PENDING order → order REVIEW_REQUIRED (holds protected from expiry),
 *                  READY attempts CANCELED, logs, APPROVAL_EVIDENCE_INCOMPLETE, ORDER_REVIEW_REQUIRED (no
 *                  ORDER_PAYMENT_EXCESS — nothing was recorded as EXCESS). Any other order: the case only.
 *
 * Refused (nothing written, logged): an empty MID allowlist (configuration error, every path), the approval of an
 * in-flight payment of an order waiting for it (NOT_EXCESS_PATH — the normal Tx2 in tx2-sale.ts), anything this
 * classification does not know (OUT_OF_SCOPE), and inconsistent rows.
 *
 * The decision is `decideApproval` with the caller's policy. Only the merchant id allowlist matters on the excess
 * branches; a normal-path decision (SELL / REVIEW with an order transition) is never written here.
 *
 * Approval evidence (A-042): status, role and every evidence column in ONE UPDATE (`approvalColumnsFor`), guarded by the
 * payment's previous status. A second notification finds the payment SUCCEEDED (ALREADY_APPLIED) and writes nothing;
 * the evidence trigger makes the row immutable afterwards. The review case INSERT uses the open partial unique
 * (review_cases_open_dedupe_uq) as its conflict target: an existing OPEN / IN_PROGRESS case for the same payment is
 * reused, a RESOLVED one does not block a new OPEN case.
 *
 * Lock order (§13.2): quota → order → payments of the order (id order). Seats, holds and tickets are not touched, so
 * they are not locked; review_cases is written last and holds no lock the others need. No provider / network call.
 */
import { runBookingTx, type BookingTxDeps } from "../booking/tx";
import type { SqlExecutor } from "../db/sql";
import { AppError } from "../lib/errors";
import { appendOrderEvent, openPaymentReviewCase, orderPaymentExcessPayload, orderReviewRequiredPayload, type ReviewCaseRef } from "./records";
import { decideApproval, evidenceGaps, orderPaymentInconsistencies, type ApprovalPolicy, type EvidenceGap, type ReviewPlan } from "./state-machine";
import { MAX_PROVIDER_PAYMENT_ID_LENGTH, MERCHANT_PAYMENT_REF, type NormalizedApprovedPayment, type PaymentProviderName } from "./providers/types";
import { allowListFromSnapshot } from "./policy-snapshot";
import { lockOrderForPayment, lockOrderPayments, readOrderHolds } from "./tx-common";

export type ExcessSource = "WEBHOOK" | "PG_REQUERY" | "RETURN";

export interface ExcessApprovalInput {
  provider: PaymentProviderName;
  /** The provider's normalised APPROVED payment (confirm or lookup by payment key). */
  approved: NormalizedApprovedPayment;
  /** Who found the approval (payment / order status log source). */
  source: ExcessSource;
}

export type ExcessPath = "PENDING_REVIEW" | "PAID_EXTRA" | "CLOSED_ORDER" | "ADDITIONAL_EXCESS" | "REVIEW_IN_FLIGHT";

export type ExcessRefusal =
  | "INVALID_INPUT"
  | "PAYMENT_NOT_FOUND"
  | "PROVIDER_MISMATCH"
  | "WRONG_PAYMENT" //          the approval names another payment key / reference
  | "UNRECORDABLE_APPROVAL" //  the DB cannot store this evidence (A-038 / A-039) — escalate, never write partially
  | "PAYMENT_STATE_NOT_APPROVABLE"
  | "MERCHANT_ID_UNVERIFIED" // the merchant id allowlist is not configured — configuration error, nothing written
  | "INCONSISTENT_STATE"
  | "KEY_CONFLICT" //           payment key or PG transaction id already recorded on another payment (unique index)
  | "NOT_EXCESS_PATH" //        approval of a CONFIRMING / UNKNOWN payment itself — the sale unit, not this one
  | "OUT_OF_SCOPE"; //          a combination this classification does not know (fail-closed default)

export type ExcessOutcome =
  | {
      kind: "settled";
      path: ExcessPath;
      orderId: string;
      paymentId: string;
      /** The EXCESS_PAYMENT case (kept for callers of unit 3b). */
      reviewCaseId: string;
      reviewCaseCreated: boolean;
      /** Every case written / reused: EXCESS_PAYMENT, plus APPROVAL_EVIDENCE_INCOMPLETE when evidence has gaps (H3). */
      reviewCases: ReviewCaseRef[];
      canceledReady: string[];
    }
  /**
   * H3: the approval cannot be recorded (no approvedAt, method unrecordable). `protected`: a PENDING order was moved to
   * REVIEW_REQUIRED so its holds cannot expire (Unit 3d); otherwise only the case(s) were written.
   */
  | { kind: "evidence_incomplete"; orderId: string; paymentId: string; gaps: EvidenceGap[]; reviewCase: ReviewCaseRef; reviewCases: ReviewCaseRef[]; protected: boolean; canceledReady: string[] }
  | { kind: "already_applied"; orderId: string; paymentId: string }
  | { kind: "refused"; reason: ExcessRefusal; orderId: string | null; paymentId: string | null; orderStatus: string | null; paymentStatus: string | null };

const PROVIDERS: readonly PaymentProviderName[] = ["MOCK", "TOSS"];
const SOURCES: readonly ExcessSource[] = ["WEBHOOK", "PG_REQUERY", "RETURN"];

export function validExcessInput(i: ExcessApprovalInput): boolean {
  if (typeof i !== "object" || i === null || !PROVIDERS.includes(i.provider) || !SOURCES.includes(i.source)) return false;
  const a = i.approved;
  return (
    typeof a === "object" &&
    a !== null &&
    typeof a.merchantPaymentRef === "string" &&
    MERCHANT_PAYMENT_REF.test(a.merchantPaymentRef) &&
    typeof a.providerPaymentId === "string" &&
    a.providerPaymentId.length > 0 &&
    a.providerPaymentId.length <= MAX_PROVIDER_PAYMENT_ID_LENGTH &&
    !/[^\x21-\x7e]/.test(a.providerPaymentId) &&
    typeof a.approvedAmount === "bigint" &&
    a.approvedAmount > BigInt(0)
  );
}

/** Which approved excess path a REVIEW plan is, or why it is not one of them. Exported for the unit tests. */
/** Orders whose status a further late approval leaves exactly as it is (2026-11-28 decision, DECISIONS A-056 row). */
const ADDITIONAL_ORDER_STATUSES: readonly string[] = ["REVIEW_REQUIRED", "PAYMENT_CONFIRMING", "PAYMENT_UNKNOWN", "UNFULFILLED", "REFUNDED"];

export function excessPathOf(plan: ReviewPlan, orderStatus: string, paymentStatus: string): ExcessPath | "NOT_EXCESS_PATH" | "OUT_OF_SCOPE" {
  if (plan.reasons.includes("LATE_APPROVAL_AFTER_FAILURE") || plan.reasons.includes("LATE_APPROVAL_AFTER_CANCEL")) return "PENDING_REVIEW";
  if (!plan.reasons.includes("ORDER_ALREADY_SETTLED")) return "NOT_EXCESS_PATH";
  // An in-flight payment is the normal Tx2's, except when its order already went to review (Unit 3d).
  if (paymentStatus === "CONFIRMING" || paymentStatus === "UNKNOWN") return orderStatus === "REVIEW_REQUIRED" ? "REVIEW_IN_FLIGHT" : "NOT_EXCESS_PATH";
  if (paymentStatus !== "FAILED" && paymentStatus !== "CANCELED") return "OUT_OF_SCOPE";
  if (orderStatus === "PAID") return "PAID_EXTRA";
  if (orderStatus === "EXPIRED" || orderStatus === "CANCELED") return "CLOSED_ORDER";
  if (ADDITIONAL_ORDER_STATUSES.includes(orderStatus)) return "ADDITIONAL_EXCESS";
  return "OUT_OF_SCOPE";
}

class KeyConflict extends AppError {
  constructor() {
    super("INVALID_STATE_TRANSITION", "이미 다른 결제에 기록된 승인입니다.");
  }
}

type Refused = Extract<ExcessOutcome, { kind: "refused" }>;
function refused(reason: ExcessRefusal, ctx: Partial<Omit<Refused, "kind" | "reason">> = {}): Refused {
  return { kind: "refused", reason, orderId: ctx.orderId ?? null, paymentId: ctx.paymentId ?? null, orderStatus: ctx.orderStatus ?? null, paymentStatus: ctx.paymentStatus ?? null };
}

const midMismatchOf = (a: NormalizedApprovedPayment, policy: ApprovalPolicy) => a.merchantId !== null && policy.expectedMerchantIds.length > 0 && !policy.expectedMerchantIds.includes(a.merchantId);
const midDetail = (a: NormalizedApprovedPayment) => ({ reportedMerchantId: a.merchantId, reason: "not_in_allowlist" });

async function body(tx: SqlExecutor, input: ExcessApprovalInput, policy: ApprovalPolicy): Promise<ExcessOutcome> {
  const a = input.approved;
  const [found] = await tx<{ id: string; order_id: string }>(`SELECT "id", "order_id" FROM "payments" WHERE "merchant_payment_ref" = $1`, [a.merchantPaymentRef]);
  if (!found) return refused("PAYMENT_NOT_FOUND");
  const locked = await lockOrderForPayment(tx, found.order_id);
  if (!locked) return refused("INCONSISTENT_STATE", { paymentId: found.id });
  const order = locked.snapshot;
  const payments = await lockOrderPayments(tx, order.id);
  const payment = payments.find((p) => p.id === found.id);
  const ctx = { orderId: order.id, paymentId: found.id, orderStatus: order.status, paymentStatus: payment?.status ?? null };
  if (!payment) return refused("INCONSISTENT_STATE", ctx);
  if (payment.provider !== input.provider) return refused("PROVIDER_MISMATCH", ctx);
  // The approval of an in-flight payment is the normal Tx2's (tx2-sale.ts) — unless its order is already REVIEW_REQUIRED.
  if ((payment.status === "CONFIRMING" || payment.status === "UNKNOWN") && order.status !== "REVIEW_REQUIRED") {
    console.error(`[payment-tx2-excess] approval not recorded: NOT_EXCESS_PATH order=${order.id} payment=${payment.id}`);
    return refused("NOT_EXCESS_PATH", ctx);
  }
  const holds = await readOrderHolds(tx, order.id);

  const d = decideApproval(order, payment, payments, holds, [], a, { ...policy, allowList: allowListFromSnapshot(payment.methodPolicySnapshot).allowList });
  if (d.kind === "REFUSE") {
    if (d.reason === "ALREADY_APPLIED") return { kind: "already_applied", orderId: order.id, paymentId: payment.id };
    if (d.reason === "UNRECORDABLE_APPROVAL") return unrecordable(tx, input, policy, locked.orderNumber, order, payments, holds, ctx);
    if (d.reason === "MERCHANT_ID_UNVERIFIED") console.error(`[payment-tx2-excess] approval not recorded: merchant id allowlist not configured order=${order.id}`);
    return refused(d.reason, ctx);
  }
  if (d.kind === "SELL") return refused("NOT_EXCESS_PATH", ctx); // unreachable with FAIL_CLOSED; never sold here
  const path = excessPathOf(d, order.status, payment.status);
  if (path === "NOT_EXCESS_PATH" || path === "OUT_OF_SCOPE") {
    console.error(`[payment-tx2-excess] approval not recorded: ${path} order=${order.id} payment=${payment.id}`);
    return refused(path, ctx);
  }
  // decideApproval checks consistency on the PENDING path; every other path is checked here (e.g. a PAID order whose
  // holds are not all CONVERTED, a closed order with a live hold or an in-flight payment, a PAYMENT_CONFIRMING order
  // without exactly one CONFIRMING payment and all holds CONFIRMING, a REVIEW_REQUIRED order with a READY attempt).
  if (path !== "PENDING_REVIEW" && orderPaymentInconsistencies(order, payments, holds).length > 0) {
    console.error(`[payment-tx2-excess] order left untouched: inconsistent state order=${order.id}`);
    return refused("INCONSISTENT_STATE", ctx);
  }

  const c = d.approvalColumns;
  if (d.order) {
    const [o] = await tx<{ id: string }>(`UPDATE "orders" SET "status" = 'REVIEW_REQUIRED', "updated_at" = now() WHERE "id" = $1::uuid AND "status" = 'PENDING' RETURNING "id"`, [order.id]);
    if (!o) throw new Error("tx2-excess: order precondition lost under lock");
  }
  // A-042: the whole approval in ONE statement, guarded by the status read under the lock.
  const p = await tx<{ id: string }>(
    `UPDATE "payments" SET "status" = 'SUCCEEDED', "role" = 'EXCESS', "approved_amount" = $3::bigint, "approved_at" = $4::timestamptz,
            "pg_transaction_id" = $5, "provider_payment_id" = $6, "method_type" = $7, "provider_method_raw" = $8,
            "card_company" = $9, "easy_pay_provider" = $10, "updated_at" = now()
      WHERE "id" = $1::uuid AND "status" = $2 RETURNING "id"`,
    [payment.id, payment.status, c.approved_amount.toString(), c.approved_at.toISOString(), c.pg_transaction_id, c.provider_payment_id, c.method_type, c.provider_method_raw, c.card_company, c.easy_pay_provider],
  );
  if (p.length !== 1) throw new Error("tx2-excess: payment precondition lost under lock");
  await tx(`INSERT INTO "payment_status_logs" ("payment_id", "from_status", "to_status", "source", "note") VALUES ($1::uuid, $2, 'SUCCEEDED', $3, $4)`, [
    payment.id,
    payment.status,
    input.source,
    `excess approval: ${d.reasons.join(",")}`,
  ]);
  for (const id of d.cancelReady) {
    const r = await tx<{ id: string }>(`UPDATE "payments" SET "status" = 'CANCELED', "canceled_at" = now(), "updated_at" = now() WHERE "id" = $1::uuid AND "status" = 'READY' RETURNING "id"`, [id]);
    if (r.length !== 1) throw new Error("tx2-excess: READY attempt changed under lock");
    await tx(`INSERT INTO "payment_status_logs" ("payment_id", "from_status", "to_status", "source", "note") VALUES ($1::uuid, 'READY', 'CANCELED', $2, 'order moved to review: late approval of another attempt')`, [id, input.source]);
  }
  if (d.order)
    await tx(`INSERT INTO "order_status_logs" ("order_id", "from_status", "to_status", "source", "note") VALUES ($1::uuid, 'PENDING', 'REVIEW_REQUIRED', $2, $3)`, [
      order.id,
      input.source,
      `late approval of a ${payment.status} payment`,
    ]);

  // Review cases: CRITICAL / OPEN / payment:<id> (DECISIONS A-056 common row rule). No personal data in detail.
  const orderStatusAfter = d.order ? d.order.to : order.status;
  const excessCase = await openPaymentReviewCase(tx, {
    type: "EXCESS_PAYMENT",
    orderId: order.id,
    paymentId: payment.id,
    detail: {
      path,
      reasons: d.reasons,
      paymentStatusBefore: payment.status,
      orderStatus: orderStatusAfter,
      approvedAmount: c.approved_amount.toString(),
      requestedAmount: payment.requestedAmount.toString(),
      currency: a.currency,
      methodType: c.method_type,
      source: input.source,
    },
  });
  const reviewCases = [excessCase];
  if (d.caseTypes.includes("MERCHANT_ID_MISMATCH"))
    reviewCases.push(await openPaymentReviewCase(tx, { type: "MERCHANT_ID_MISMATCH", orderId: order.id, paymentId: payment.id, detail: { ...midDetail(a), path } }));
  const gaps = evidenceGaps(a);
  if (gaps.length > 0)
    reviewCases.push(await openPaymentReviewCase(tx, { type: "APPROVAL_EVIDENCE_INCOMPLETE", orderId: order.id, paymentId: payment.id, detail: { gaps, recorded: true, path } }));

  // Outbox (same transaction, order locked): the excess fact, then the order's new status when it changed.
  await appendOrderEvent(tx, order.id, "ORDER_PAYMENT_EXCESS", orderPaymentExcessPayload({ orderNumber: locked.orderNumber, status: orderStatusAfter, excessAmount: c.approved_amount, path }));
  if (d.order) await appendOrderEvent(tx, order.id, "ORDER_REVIEW_REQUIRED", orderReviewRequiredPayload({ orderNumber: locked.orderNumber, caseTypes: reviewCases.map((r) => r.type) }));

  return {
    kind: "settled",
    path,
    orderId: order.id,
    paymentId: payment.id,
    reviewCaseId: excessCase.id!,
    reviewCaseCreated: excessCase.created,
    reviewCases,
    canceledReady: d.cancelReady,
  };
}

/**
 * An approval that cannot be stored as SUCCEEDED (A-038 / A-039 / A-042): the payment row is never touched.
 * FAILED/CANCELED attempt of a PENDING order → the order is moved to REVIEW_REQUIRED so Step 5 expiry (PENDING only)
 * cannot release its holds, other READY attempts are CANCELED, logs + case + ORDER_REVIEW_REQUIRED. Otherwise: case only.
 */
async function unrecordable(
  tx: SqlExecutor,
  input: ExcessApprovalInput,
  policy: ApprovalPolicy,
  orderNumber: string,
  order: Awaited<ReturnType<typeof lockOrderForPayment>> extends infer L ? (L extends { snapshot: infer S } ? S : never) : never,
  payments: Awaited<ReturnType<typeof lockOrderPayments>>,
  holds: Awaited<ReturnType<typeof readOrderHolds>>,
  ctx: { orderId: string; paymentId: string; orderStatus: string; paymentStatus: string | null },
): Promise<ExcessOutcome> {
  const a = input.approved;
  const payment = payments.find((p) => p.id === ctx.paymentId)!;
  const gaps = evidenceGaps(a);
  const protect = (payment.status === "FAILED" || payment.status === "CANCELED") && order.status === "PENDING" && order.confirmedPaymentId === null;
  const canceledReady: string[] = [];
  if (protect) {
    if (orderPaymentInconsistencies(order, payments, holds).length > 0) {
      console.error(`[payment-tx2-excess] order left untouched: inconsistent state order=${order.id}`);
      return refused("INCONSISTENT_STATE", ctx);
    }
    const [o] = await tx<{ id: string }>(`UPDATE "orders" SET "status" = 'REVIEW_REQUIRED', "updated_at" = now() WHERE "id" = $1::uuid AND "status" = 'PENDING' RETURNING "id"`, [order.id]);
    if (!o) throw new Error("tx2-excess: order precondition lost under lock");
    for (const r of payments.filter((p) => p.id !== payment.id && p.status === "READY")) {
      const c = await tx<{ id: string }>(`UPDATE "payments" SET "status" = 'CANCELED', "canceled_at" = now(), "updated_at" = now() WHERE "id" = $1::uuid AND "status" = 'READY' RETURNING "id"`, [r.id]);
      if (c.length !== 1) throw new Error("tx2-excess: READY attempt changed under lock");
      await tx(`INSERT INTO "payment_status_logs" ("payment_id", "from_status", "to_status", "source", "note") VALUES ($1::uuid, 'READY', 'CANCELED', $2, 'order moved to review: unrecordable late approval of another attempt')`, [r.id, input.source]);
      canceledReady.push(r.id);
    }
    await tx(`INSERT INTO "order_status_logs" ("order_id", "from_status", "to_status", "source", "note") VALUES ($1::uuid, 'PENDING', 'REVIEW_REQUIRED', $2, $3)`, [
      order.id,
      input.source,
      `unrecordable late approval of a ${payment.status} payment`,
    ]);
  }
  const reviewCases: ReviewCaseRef[] = [
    await openPaymentReviewCase(tx, {
      type: "APPROVAL_EVIDENCE_INCOMPLETE",
      orderId: order.id,
      paymentId: payment.id,
      detail: { gaps, recorded: false, paymentStatus: payment.status, orderStatus: protect ? "REVIEW_REQUIRED" : order.status, orderProtected: protect },
    }),
  ];
  if (midMismatchOf(a, policy)) reviewCases.push(await openPaymentReviewCase(tx, { type: "MERCHANT_ID_MISMATCH", orderId: order.id, paymentId: payment.id, detail: { ...midDetail(a), recorded: false } }));
  if (protect) await appendOrderEvent(tx, order.id, "ORDER_REVIEW_REQUIRED", orderReviewRequiredPayload({ orderNumber, caseTypes: reviewCases.map((r) => r.type) }));
  return { kind: "evidence_incomplete", orderId: order.id, paymentId: payment.id, gaps, reviewCase: reviewCases[0], reviewCases, protected: protect, canceledReady };
}

/**
 * Records one approved-but-not-sellable payment. Idempotent and safe to run concurrently (callers serialise on the
 * quota / order / payment locks; the second finds the payment SUCCEEDED). Never sells, never issues a ticket.
 */
export async function settleExcessApproval(deps: BookingTxDeps, input: ExcessApprovalInput, policy: ApprovalPolicy): Promise<ExcessOutcome> {
  if (!validExcessInput(input)) return refused("INVALID_INPUT");
  try {
    return await runBookingTx(deps, {
      name: "payment.tx2.excess",
      fn: (tx) => body(tx, input, policy),
      constraints: { unique: { payments_provider_payment_id_uq: () => new KeyConflict(), payments_provider_pg_txn_uq: () => new KeyConflict() } },
    });
  } catch (e) {
    if (e instanceof KeyConflict) return refused("KEY_CONFLICT"); // rolled back: nothing written
    throw e;
  }
}
