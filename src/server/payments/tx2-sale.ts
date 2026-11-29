/**
 * Tx2 — normal sale confirmation (Step 6 unit 3c checkpoint B, DATABASE §11.6 Tx2, §11.7, DECISIONS A-030, A-032,
 * A-042 ④, A-013, A-022). Applies a provider APPROVED result to a payment that is itself in flight.
 *
 * ONE booking transaction, global lock order (§13.2):
 *   0. find the attempt by merchant reference (no lock), 1. purchase_quotas, 2. orders, 3. the order's payments (id
 *   order), 5. the items' session_seats (id ascending, Step 5 lockSeatsSorted), 6. seat_holds (by UPDATE), 7. tickets
 *   (INSERT). Decisions come from `decideApproval` on rows read under these locks. No provider / network call.
 *
 * Entry: payment CONFIRMING / UNKNOWN of an order PAYMENT_CONFIRMING / PAYMENT_UNKNOWN with no confirmed payment.
 *   SELL (all of: amounts equal, KRW, mId in the allowlist, allowed method = requested method, complete evidence incl.
 *     approvedAt and PG transaction id, every hold CONFIRMING and every seat AVAILABLE / unowned):
 *     seats → SOLD (sold_order_item_id), holds → CONVERTED, payment → SUCCEEDED / PRIMARY (A-042: status, role and all
 *     evidence in ONE UPDATE), order → PAID (confirmed_payment_id, paid_at, closed_at), one ticket per item
 *     (NZR-<UUIDv4>), order / payment / seat logs, outbox ORDER_PAID. Quota unchanged (the seats stay counted).
 *   REVIEW (any reason): payment → SUCCEEDED / EXCESS, order → REVIEW_REQUIRED, holds stay CONFIRMING (seats
 *     protected), no seat / ticket change, review cases for every case type whose severity is decided
 *     (UNFULFILLABLE_APPROVAL, APPROVAL_EVIDENCE_INCOMPLETE; AMOUNT_MISMATCH / DISALLOWED_METHOD are skipped and
 *     reported), outbox ORDER_PAYMENT_EXCESS + ORDER_REVIEW_REQUIRED.
 *   Unrecordable evidence (no approvedAt, OTHER without raw label): nothing but an APPROVAL_EVIDENCE_INCOMPLETE case —
 *     payment, order and holds keep their protected state (H3).
 *   Refused, nothing written: MID allowlist empty or mId not in it (H2), another payment's approval, inconsistent
 *     rows, key conflicts, and an in-flight payment whose order is in any other state (e.g. REVIEW_REQUIRED —
 *     POLICY_UNDECIDED).
 *   Already SUCCEEDED: idempotent no-op (repeated return / webhook / requery).
 * A FAILED / CANCELED payment is not this path: `applyApproval` hands it to the EXCESS settlement (tx2-excess.ts).
 *
 * All-or-nothing: any failing statement — or a deferred constraint trigger at COMMIT (PRIMARY ⇔ confirmed payment,
 * SOLD seat without live hold) — rolls the whole sale back (no partial sale, no orphan ticket).
 */
import { lockSeatsSorted } from "../booking/locks";
import { runBookingTx, type BookingTxDeps } from "../booking/tx";
import type { SqlExecutor } from "../db/sql";
import { AppError } from "../lib/errors";
import {
  appendOrderEvent,
  newTicketNumber,
  openPaymentReviewCase,
  orderPaidPayload,
  orderPaymentExcessPayload,
  orderReviewRequiredPayload,
  type ReviewCaseRef,
} from "./records";
import { allowListFromSnapshot } from "./policy-snapshot";
import { decideApproval, evidenceGaps, type ApprovalPolicy, type EvidenceGap, type ReviewReason, type SeatSnapshot } from "./state-machine";

/**
 * What the caller provides: the merchant-id allowlist of this environment (H2). The method allow-list is NOT taken from
 * the caller or the current configuration — it is the snapshot stored on the payment attempt at start (A-030 / A-058).
 */
export type SalePolicy = Pick<ApprovalPolicy, "expectedMerchantIds">;
import { settleExcessApproval, settleInFlightReviewApproval, validExcessInput, type ExcessApprovalInput, type ExcessOutcome } from "./tx2-excess";
import { lockOrderForPayment, lockOrderPayments, readOrderHolds } from "./tx-common";

export type SaleInput = ExcessApprovalInput;

export type SaleRefusal =
  | "INVALID_INPUT"
  | "PAYMENT_NOT_FOUND"
  | "PROVIDER_MISMATCH"
  | "WRONG_PAYMENT"
  | "PAYMENT_STATE_NOT_APPROVABLE"
  | "MERCHANT_ID_UNVERIFIED" //  H2 fail-closed (detail: unconfigured | mismatch)
  | "INCONSISTENT_STATE"
  | "KEY_CONFLICT"
  | "POLICY_UNDECIDED"; //       in-flight payment of an order outside PAYMENT_CONFIRMING / PAYMENT_UNKNOWN

export type SaleOutcome =
  | { kind: "sold"; orderId: string; paymentId: string; tickets: { id: string; ticketNumber: string; orderItemId: string }[] }
  | { kind: "review"; orderId: string; paymentId: string; reasons: ReviewReason[]; reviewCases: ReviewCaseRef[] }
  | { kind: "evidence_incomplete"; orderId: string; paymentId: string; gaps: EvidenceGap[]; reviewCase: ReviewCaseRef }
  | { kind: "already_applied"; orderId: string; paymentId: string }
  | { kind: "refused"; reason: SaleRefusal; detail?: string; orderId: string | null; paymentId: string | null; orderStatus: string | null; paymentStatus: string | null };

type Internal = SaleOutcome | { kind: "excess_path" } | { kind: "in_flight_review_excess" };

class KeyConflict extends AppError {
  constructor() {
    super("INVALID_STATE_TRANSITION", "이미 다른 결제에 기록된 승인입니다.");
  }
}

type Refused = Extract<SaleOutcome, { kind: "refused" }>;
function refused(reason: SaleRefusal, ctx: Partial<Omit<Refused, "kind" | "reason">> = {}): Refused {
  return { kind: "refused", reason, detail: ctx.detail, orderId: ctx.orderId ?? null, paymentId: ctx.paymentId ?? null, orderStatus: ctx.orderStatus ?? null, paymentStatus: ctx.paymentStatus ?? null };
}

async function body(tx: SqlExecutor, input: SaleInput, salePolicy: SalePolicy): Promise<Internal> {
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
  if (payment.status === "FAILED" || payment.status === "CANCELED") return { kind: "excess_path" };

  // Seats (step 5) before holds (step 6); every item of the order, id order.
  const items = await tx<{ id: string; session_seat_id: string }>(`SELECT "id", "session_seat_id" FROM "order_items" WHERE "order_id" = $1::uuid ORDER BY "id"`, [order.id]);
  const lockedSeats = items.length > 0 ? await lockSeatsSorted(tx, items.map((i) => i.session_seat_id)) : [];
  const holds = await readOrderHolds(tx, order.id);
  const seats: SeatSnapshot[] = lockedSeats.map((s) => ({
    id: s.id,
    status: s.showSessionId === locked.showSessionId ? (s.status as SeatSnapshot["status"]) : "BLOCKED", // a foreign seat is never sellable
    soldOrderItemId: s.soldOrderItemId,
  }));

  // A-030 / A-058: the attempt's own start-time allow-list; missing / invalid → empty (fail-closed), never the current config.
  const snapshot = allowListFromSnapshot(payment.methodPolicySnapshot);
  if (snapshot.status !== "ok") console.error(`[payment-tx2-sale] policy snapshot ${snapshot.status}: nothing allowed order=${order.id} payment=${payment.id}`);
  const policy: ApprovalPolicy = { allowList: snapshot.allowList, expectedMerchantIds: salePolicy.expectedMerchantIds };
  const d = decideApproval(order, payment, payments, holds, seats, a, policy);
  if (d.kind === "REFUSE") {
    if (d.reason === "ALREADY_APPLIED") return { kind: "already_applied", orderId: order.id, paymentId: payment.id };
    if (d.reason === "UNRECORDABLE_APPROVAL") {
      const gaps = evidenceGaps(a);
      const reviewCase = await openPaymentReviewCase(tx, {
        type: "APPROVAL_EVIDENCE_INCOMPLETE",
        orderId: order.id,
        paymentId: payment.id,
        detail: { gaps, recorded: false, paymentStatus: payment.status, orderStatus: order.status },
      });
      return { kind: "evidence_incomplete", orderId: order.id, paymentId: payment.id, gaps, reviewCase };
    }
    if (d.reason === "MERCHANT_ID_UNVERIFIED") console.error(`[payment-tx2-sale] approval not recorded: merchant id ${d.detail} order=${order.id} payment=${payment.id}`);
    return refused(d.reason, { ...ctx, detail: d.detail });
  }
  if (d.kind === "REVIEW" && d.order === null) {
    // D4 (user decision 2026-11-29): an in-flight payment of an order already REVIEW_REQUIRED (another late approval
    // came first) is a real approval that cannot be sold: applyApproval records it as additional EXCESS in its own
    // transaction (re-locked, re-decided). Any other order state stays refused.
    if (order.status === "REVIEW_REQUIRED") return { kind: "in_flight_review_excess" };
    // An in-flight payment of an order that is not waiting for it in any other state.
    console.error(`[payment-tx2-sale] approval not recorded: POLICY_UNDECIDED order=${order.id} status=${order.status} payment=${payment.id}`);
    return refused("POLICY_UNDECIDED", ctx);
  }

  const c = d.approvalColumns;
  const approve = async (role: "PRIMARY" | "EXCESS") => {
    const p = await tx<{ id: string }>(
      `UPDATE "payments" SET "status" = 'SUCCEEDED', "role" = $3, "approved_amount" = $4::bigint, "approved_at" = $5::timestamptz,
              "pg_transaction_id" = $6, "provider_payment_id" = $7, "method_type" = $8, "provider_method_raw" = $9,
              "card_company" = $10, "easy_pay_provider" = $11, "updated_at" = now()
        WHERE "id" = $1::uuid AND "status" = $2 RETURNING "id"`,
      [payment.id, payment.status, role, c.approved_amount.toString(), c.approved_at.toISOString(), c.pg_transaction_id, c.provider_payment_id, c.method_type, c.provider_method_raw, c.card_company, c.easy_pay_provider],
    );
    if (p.length !== 1) throw new Error("tx2-sale: payment precondition lost under lock");
    await tx(`INSERT INTO "payment_status_logs" ("payment_id", "from_status", "to_status", "source", "note") VALUES ($1::uuid, $2, 'SUCCEEDED', $3, $4)`, [
      payment.id,
      payment.status,
      input.source,
      role === "PRIMARY" ? "sale confirmed" : `approval needs review: ${d.kind === "REVIEW" ? d.reasons.join(",") : ""}`,
    ]);
  };

  if (d.kind === "REVIEW") {
    const [o] = await tx<{ id: string }>(`UPDATE "orders" SET "status" = 'REVIEW_REQUIRED', "updated_at" = now() WHERE "id" = $1::uuid AND "status" = $2 RETURNING "id"`, [order.id, order.status]);
    if (!o) throw new Error("tx2-sale: order precondition lost under lock");
    await approve("EXCESS");
    await tx(`INSERT INTO "order_status_logs" ("order_id", "from_status", "to_status", "source", "note") VALUES ($1::uuid, $2, 'REVIEW_REQUIRED', $3, $4)`, [
      order.id,
      order.status,
      input.source,
      `approval needs review: ${d.reasons.join(",")}`,
    ]);
    const gaps = evidenceGaps(a);
    const reviewCases: ReviewCaseRef[] = [];
    for (const type of d.caseTypes)
      reviewCases.push(
        await openPaymentReviewCase(tx, {
          type,
          orderId: order.id,
          paymentId: payment.id,
          detail:
            type === "APPROVAL_EVIDENCE_INCOMPLETE"
              ? { gaps, recorded: true, path: "NORMAL_REVIEW" }
              : { reasons: d.reasons, path: "NORMAL_REVIEW", orderStatusBefore: order.status, policySnapshot: snapshot.status },
        }),
      );
    await appendOrderEvent(tx, order.id, "ORDER_PAYMENT_EXCESS", orderPaymentExcessPayload({ orderNumber: locked.orderNumber, status: "REVIEW_REQUIRED", excessAmount: c.approved_amount, path: "NORMAL_REVIEW" }));
    await appendOrderEvent(tx, order.id, "ORDER_REVIEW_REQUIRED", orderReviewRequiredPayload({ orderNumber: locked.orderNumber, caseTypes: d.caseTypes }));
    return { kind: "review", orderId: order.id, paymentId: payment.id, reasons: d.reasons, reviewCases };
  }

  // ── SELL (§11.7), in lock order: seats → holds → payment → order → tickets → logs → outbox ──
  const itemBySeat = new Map(d.seats.map((s) => [s.id, s.soldOrderItemId]));
  for (const seatId of [...itemBySeat.keys()].sort()) {
    const r = await tx<{ id: string }>(
      `UPDATE "session_seats" SET "status" = 'SOLD', "sold_order_item_id" = $2::uuid, "updated_at" = now()
        WHERE "id" = $1::uuid AND "status" = 'AVAILABLE' AND "sold_order_item_id" IS NULL RETURNING "id"`,
      [seatId, itemBySeat.get(seatId)],
    );
    if (r.length !== 1) throw new Error("tx2-sale: seat precondition lost under lock");
  }
  const h = await tx<{ id: string }>(`UPDATE "seat_holds" SET "status" = 'CONVERTED', "ended_at" = now(), "updated_at" = now() WHERE "order_id" = $1::uuid AND "status" = 'CONFIRMING' RETURNING "id"`, [order.id]);
  const planned = new Set(d.holds.map((x) => x.id));
  if (h.length !== planned.size || h.some((x) => !planned.has(x.id))) throw new Error("tx2-sale: hold set changed under lock");
  await approve("PRIMARY");
  const [paid] = await tx<{ paid_at: Date }>(
    `UPDATE "orders" SET "status" = 'PAID', "confirmed_payment_id" = $3::uuid, "paid_at" = now(), "closed_at" = now(), "updated_at" = now()
      WHERE "id" = $1::uuid AND "status" = $2 AND "confirmed_payment_id" IS NULL RETURNING "paid_at"`,
    [order.id, order.status, payment.id],
  );
  if (!paid) throw new Error("tx2-sale: order precondition lost under lock");
  const tickets: { id: string; ticketNumber: string; orderItemId: string }[] = [];
  for (const t of d.ticketsFor) {
    const ticketNumber = newTicketNumber();
    const [row] = await tx<{ id: string }>(
      `INSERT INTO "tickets" ("ticket_number", "order_item_id", "session_seat_id", "status", "issued_at") VALUES ($1, $2::uuid, $3::uuid, 'ISSUED', now()) RETURNING "id"`,
      [ticketNumber, t.orderItemId, t.sessionSeatId],
    );
    tickets.push({ id: row.id, ticketNumber, orderItemId: t.orderItemId });
  }
  await tx(`INSERT INTO "order_status_logs" ("order_id", "from_status", "to_status", "source", "note") VALUES ($1::uuid, $2, 'PAID', $3, 'sale confirmed')`, [order.id, order.status, input.source]);
  for (const s of d.seats)
    await tx(`INSERT INTO "seat_status_logs" ("session_seat_id", "from_status", "to_status", "order_item_id", "reason", "actor_type") VALUES ($1::uuid, 'AVAILABLE', 'SOLD', $2::uuid, 'sale confirmed', 'SYSTEM')`, [
      s.id,
      s.soldOrderItemId,
    ]);
  await appendOrderEvent(tx, order.id, "ORDER_PAID", orderPaidPayload({ orderNumber: locked.orderNumber, seatCount: tickets.length, totalAmount: order.totalAmount, paidAt: paid.paid_at }));
  return { kind: "sold", orderId: order.id, paymentId: payment.id, tickets };
}

/** Normal Tx2 only. A FAILED / CANCELED payment is reported as refused PAYMENT_STATE_NOT_APPROVABLE — use applyApproval. */
export async function confirmSale(deps: BookingTxDeps, input: SaleInput, policy: SalePolicy): Promise<SaleOutcome> {
  const r = await run(deps, input, policy);
  if (r.kind === "excess_path" || r.kind === "in_flight_review_excess") return refused("PAYMENT_STATE_NOT_APPROVABLE", { detail: r.kind });
  return r;
}

async function run(deps: BookingTxDeps, input: SaleInput, policy: SalePolicy): Promise<Internal> {
  if (!validExcessInput(input)) return refused("INVALID_INPUT");
  try {
    return await runBookingTx(deps, {
      name: "payment.tx2.sale",
      fn: (tx) => body(tx, input, policy),
      constraints: { unique: { payments_provider_payment_id_uq: () => new KeyConflict(), payments_provider_pg_txn_uq: () => new KeyConflict() } },
    });
  } catch (e) {
    if (e instanceof KeyConflict) return refused("KEY_CONFLICT"); // rolled back: nothing written
    throw e;
  }
}

/**
 * Single entry for a provider APPROVED result: the normal Tx2 for an in-flight payment, the EXCESS settlement for a
 * FAILED / CANCELED one (its own transaction, which re-locks and re-decides). Safe to call repeatedly / concurrently.
 */
export async function applyApproval(deps: BookingTxDeps, input: SaleInput, policy: SalePolicy): Promise<SaleOutcome | ExcessOutcome> {
  const r = await run(deps, input, policy);
  if (r.kind === "excess_path") return settleExcessApproval(deps, input);
  if (r.kind === "in_flight_review_excess") return settleInFlightReviewApproval(deps, input);
  return r;
}
