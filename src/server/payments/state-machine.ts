/**
 * Payment state machine — PURE decisions for the payment domain (Step 6 unit 2).
 *
 * Nothing here touches the database, a provider or the clock. Callers (later units: Tx1, Tx2, Tx3, payment start,
 * recovery) read rows under the §13.2 lock order inside `runBookingTx`, build a snapshot, ask this module what is
 * allowed, and then write exactly the transitions it returns — in ONE transaction. The DB constraints stay the last
 * line of defence (partial uniques, PRIMARY ⇔ confirmed payment deferred triggers, A-042 evidence immutability).
 *
 * Sources, and how sure each rule is:
 *   [정책]  user-confirmed policy (DECISIONS §1: D-002, D-003, D-008, D-012, D-014)
 *   [채택]  adopted design (DECISIONS §2: A-001…A-042) and the transition tables DATABASE §11.6, §11.7, §12.1–§12.3
 *   [코드]  behaviour of existing Step 5 code (order-lifecycle.ts) that this module must agree with
 *   [추론]  a technical consequence not written down as a rule — flagged in comments, listed in TEST_PLAN §7.2
 *   [미결정] needs a user decision — such paths are REFUSED here, never silently allowed
 *
 * User decisions applied (2026-11-27, DECISIONS A-055 / A-056):
 *   A-055 (M1) a success-URL amount that differs from the DB amount is a browser value, not PG evidence → NO_CHANGE:
 *         nothing is written, confirm is not called, the READY attempt stays usable. READY → FAILED is no longer a
 *         transition at all (it was DATABASE §12.2 "복귀 금액 불일치 등 명백한 위변조").
 *   A-056 (H1) a real approval found later for a FAILED payment of a PENDING order → payment SUCCEEDED/EXCESS, order
 *         REVIEW_REQUIRED, holds kept as they are (protected, never released by expiry), no ticket, operator review.
 *   2026-11-28 (separate decision recorded in the A-056 row) the same for a CANCELED attempt of a PENDING order.
 *
 * Deliberately NOT here: Q-011 (minimum remaining hold at payment start — undecided, no threshold is hard-coded),
 * Q-003 retry schedule (next_requery_at), admin actions (REVIEW_REQUIRED → PAID/UNFULFILLED/…, refunds — Step 8).
 */
import { PaymentMethodError, paymentApprovalMethodColumns } from "../db/payment-method";
import type { NormalizedApprovedPayment, ReportedPaymentState } from "./providers/types";

// ───────────────────────────── vocabularies (mirror src/server/db/constants.ts) ─────────────────────────────

export type PaymentStatus = "READY" | "CONFIRMING" | "UNKNOWN" | "SUCCEEDED" | "FAILED" | "CANCELED";
export type PaymentRole = "PRIMARY" | "EXCESS";
export type OrderStatus =
  | "PENDING"
  | "PAYMENT_CONFIRMING"
  | "PAYMENT_UNKNOWN"
  | "REVIEW_REQUIRED"
  | "UNFULFILLED"
  | "PAID"
  | "CANCELED"
  | "EXPIRED"
  | "REFUNDED";
export type HoldStatus = "ACTIVE" | "CONFIRMING" | "CONVERTED" | "RELEASED" | "EXPIRED";
export type SeatStatus = "AVAILABLE" | "SOLD" | "BLOCKED";

/** Statuses during which the seats are protected and the result is not final (D-003, D-008, D-014). */
export const PAYMENT_IN_FLIGHT: readonly PaymentStatus[] = ["READY", "CONFIRMING", "UNKNOWN"];
/** A payment past the point where the server called (or may have called) the PG: never abandoned without evidence. */
export const PAYMENT_CONFIRM_STARTED: readonly PaymentStatus[] = ["CONFIRMING", "UNKNOWN"];
/** Orders whose holds must not be released by expiry, cancellation or a new payment (D-003, A-003, D-014). */
export const ORDER_SEATS_PROTECTED: readonly OrderStatus[] = ["PAYMENT_CONFIRMING", "PAYMENT_UNKNOWN", "REVIEW_REQUIRED"];

/** D-003: protection window written by Tx1. A confirmed policy, not a setting. */
export const CONFIRM_PROTECTION_MS = 3 * 60_000;

// ───────────────────────────── 1. single-entity transition tables ─────────────────────────────

export type PaymentEvent =
  | "TX1_CONFIRM_START" //                  READY → CONFIRMING                       [채택 §12.2, A-002]
  | "ATTEMPT_ABANDONED" //                  READY → CANCELED: replaced, order canceled/expired, checkout expired,
  //                                        Tx1 validation failed                     [채택 §12.2, §11.6]
  | "APPROVAL_CONFIRMED" //                 CONFIRMING/UNKNOWN → SUCCEEDED             [채택 §12.2]
  | "FAILURE_CONFIRMED" //                  CONFIRMING/UNKNOWN → FAILED (needs evidence) [채택 §12.2, A-031]
  | "PROTECTION_ELAPSED" //                 CONFIRMING → UNKNOWN (Tx3)                 [정책 D-003, 채택 A-003]
  | "LATE_APPROVAL_FOUND"; //               FAILED/CANCELED → SUCCEEDED as EXCESS      [채택 §12.2 last row]

interface PaymentEdge {
  from: PaymentStatus;
  to: PaymentStatus;
  event: PaymentEvent;
  /** Role the payment must get with this transition (null = role stays NULL). */
  roles: readonly (PaymentRole | null)[];
}

/**
 * DATABASE §12.2 minus READY → FAILED (removed by A-055: a READY attempt is never failed on browser input — it is
 * either used by Tx1 or abandoned as CANCELED). Anything absent is refused. SUCCEEDED has no outgoing edge (A-042).
 */
export const PAYMENT_EDGES: readonly PaymentEdge[] = [
  { from: "READY", to: "CONFIRMING", event: "TX1_CONFIRM_START", roles: [null] },
  { from: "READY", to: "CANCELED", event: "ATTEMPT_ABANDONED", roles: [null] },
  { from: "CONFIRMING", to: "SUCCEEDED", event: "APPROVAL_CONFIRMED", roles: ["PRIMARY", "EXCESS"] },
  { from: "CONFIRMING", to: "FAILED", event: "FAILURE_CONFIRMED", roles: [null] },
  { from: "CONFIRMING", to: "UNKNOWN", event: "PROTECTION_ELAPSED", roles: [null] },
  { from: "UNKNOWN", to: "SUCCEEDED", event: "APPROVAL_CONFIRMED", roles: ["PRIMARY", "EXCESS"] },
  { from: "UNKNOWN", to: "FAILED", event: "FAILURE_CONFIRMED", roles: [null] },
  { from: "FAILED", to: "SUCCEEDED", event: "LATE_APPROVAL_FOUND", roles: ["EXCESS"] },
  { from: "CANCELED", to: "SUCCEEDED", event: "LATE_APPROVAL_FOUND", roles: ["EXCESS"] },
];

export type TransitionCheck = { ok: true } | { ok: false; reason: string };

export function checkPaymentTransition(from: PaymentStatus, to: PaymentStatus, event: PaymentEvent, role: PaymentRole | null = null): TransitionCheck {
  if (from === to) return { ok: false, reason: "payment_no_change" };
  const edge = PAYMENT_EDGES.find((e) => e.from === from && e.to === to);
  if (!edge) return { ok: false, reason: `payment_transition_not_allowed:${from}->${to}` };
  if (edge.event !== event) return { ok: false, reason: `payment_event_mismatch:${event}` };
  if (!edge.roles.includes(role)) return { ok: false, reason: `payment_role_not_allowed:${role ?? "null"}` };
  return { ok: true };
}

export type OrderEvent =
  | "TX1_CONFIRM_START" //       PENDING → PAYMENT_CONFIRMING                               [채택 §12.1]
  | "SALE_CONFIRMED" //          PAYMENT_CONFIRMING/PAYMENT_UNKNOWN → PAID                  [채택 §12.1, §11.7]
  | "APPROVAL_NEEDS_REVIEW" //   PAYMENT_CONFIRMING/PAYMENT_UNKNOWN → REVIEW_REQUIRED       [채택 §12.1, §11.6 Tx2]
  | "FAILURE_HOLD_REMAINS" //    PAYMENT_CONFIRMING/PAYMENT_UNKNOWN → PENDING               [채택 §12.1]
  | "FAILURE_HOLD_EXPIRED" //    PAYMENT_CONFIRMING/PAYMENT_UNKNOWN → EXPIRED               [채택 §12.1]
  | "PROTECTION_ELAPSED" //      PAYMENT_CONFIRMING → PAYMENT_UNKNOWN (Tx3)                 [정책 D-003]
  | "USER_CANCELED" //           PENDING → CANCELED (Step 5 cancelOrder)                    [코드]
  | "HOLD_EXPIRED" //            PENDING → EXPIRED (Step 5 expireOrder)                     [코드]
  | "LATE_APPROVAL_REVIEW"; //   PENDING → REVIEW_REQUIRED: real approval of a FAILED payment [정책 A-056]

/** The payment-related subset of DATABASE §12.1 plus the two Step 5 exits. Admin/refund transitions are Step 8. */
export const ORDER_EDGES: readonly { from: OrderStatus; to: OrderStatus; event: OrderEvent }[] = [
  { from: "PENDING", to: "PAYMENT_CONFIRMING", event: "TX1_CONFIRM_START" },
  { from: "PENDING", to: "CANCELED", event: "USER_CANCELED" },
  { from: "PENDING", to: "EXPIRED", event: "HOLD_EXPIRED" },
  { from: "PENDING", to: "REVIEW_REQUIRED", event: "LATE_APPROVAL_REVIEW" },
  { from: "PAYMENT_CONFIRMING", to: "PAID", event: "SALE_CONFIRMED" },
  { from: "PAYMENT_CONFIRMING", to: "REVIEW_REQUIRED", event: "APPROVAL_NEEDS_REVIEW" },
  { from: "PAYMENT_CONFIRMING", to: "PENDING", event: "FAILURE_HOLD_REMAINS" },
  { from: "PAYMENT_CONFIRMING", to: "EXPIRED", event: "FAILURE_HOLD_EXPIRED" },
  { from: "PAYMENT_CONFIRMING", to: "PAYMENT_UNKNOWN", event: "PROTECTION_ELAPSED" },
  { from: "PAYMENT_UNKNOWN", to: "PAID", event: "SALE_CONFIRMED" },
  { from: "PAYMENT_UNKNOWN", to: "REVIEW_REQUIRED", event: "APPROVAL_NEEDS_REVIEW" },
  { from: "PAYMENT_UNKNOWN", to: "PENDING", event: "FAILURE_HOLD_REMAINS" },
  { from: "PAYMENT_UNKNOWN", to: "EXPIRED", event: "FAILURE_HOLD_EXPIRED" },
];

export function checkOrderTransition(from: OrderStatus, to: OrderStatus, event: OrderEvent): TransitionCheck {
  const edge = ORDER_EDGES.find((e) => e.from === from && e.to === to && e.event === event);
  return edge ? { ok: true } : { ok: false, reason: `order_transition_not_allowed:${from}->${to}:${event}` };
}

/** DATABASE §12.3. Terminal: CONVERTED, RELEASED, EXPIRED. */
export const HOLD_EDGES: readonly { from: HoldStatus; to: HoldStatus }[] = [
  { from: "ACTIVE", to: "CONFIRMING" }, //   Tx1
  { from: "ACTIVE", to: "EXPIRED" }, //      expireOrder
  { from: "ACTIVE", to: "RELEASED" }, //     user cancel
  { from: "CONFIRMING", to: "CONVERTED" }, // sale confirmed
  { from: "CONFIRMING", to: "ACTIVE" }, //   failure confirmed, hold time remains
  { from: "CONFIRMING", to: "EXPIRED" }, //  failure confirmed, hold time over
  { from: "CONFIRMING", to: "RELEASED" }, // admin resolution (Step 8)
];

export function checkHoldTransition(from: HoldStatus, to: HoldStatus): TransitionCheck {
  return HOLD_EDGES.some((e) => e.from === from && e.to === to) ? { ok: true } : { ok: false, reason: `hold_transition_not_allowed:${from}->${to}` };
}

// ───────────────────────────── 2. snapshots read under the locks ─────────────────────────────

export interface PaymentSnapshot {
  id: string;
  status: PaymentStatus;
  role: PaymentRole | null;
  merchantPaymentRef: string;
  providerPaymentId: string | null;
  requestedAmount: bigint;
  requestedMethodType: "CARD" | "EASY_PAY";
}

export interface OrderSnapshot {
  id: string;
  status: OrderStatus;
  totalAmount: bigint;
  holdExpiresAt: Date;
  confirmProtectedUntil: Date | null;
  confirmedPaymentId: string | null;
}

export interface HoldSnapshot {
  id: string;
  orderItemId: string;
  sessionSeatId: string;
  status: HoldStatus;
}

export interface SeatSnapshot {
  id: string;
  status: SeatStatus;
  soldOrderItemId: string | null;
}

export interface PlannedTransition<S> {
  id: string;
  from: S;
  to: S;
}

export type Rejection<R extends string> = { ok: false; reason: R; detail?: string };

// ───────────────────────────── 3. order ↔ payment ↔ hold consistency ─────────────────────────────

/**
 * Combinations the documented transitions can never produce. A non-empty result means "do not act automatically"
 * (Step 5 expireOrder/cancelOrder already leave such orders untouched and report them — order-lifecycle.ts).
 * [채택 §11.4–§11.7, §12; 추론 where a combination is implied by the tables rather than stated]
 */
export function orderPaymentInconsistencies(order: OrderSnapshot, payments: readonly PaymentSnapshot[], holds: readonly HoldSnapshot[]): string[] {
  const out: string[] = [];
  const inFlight = payments.filter((p) => PAYMENT_IN_FLIGHT.includes(p.status));
  if (inFlight.length > 1) out.push("more_than_one_in_flight_payment"); // A-005 (the DB also refuses this)
  const primaries = payments.filter((p) => p.role === "PRIMARY");
  if (primaries.length > 1) out.push("more_than_one_primary_payment");
  const count = (s: HoldStatus) => holds.filter((h) => h.status === s).length;
  const allHolds = (s: HoldStatus) => holds.length > 0 && count(s) === holds.length;
  const has = (s: PaymentStatus) => payments.some((p) => p.status === s);
  const live = count("ACTIVE") + count("CONFIRMING");

  switch (order.status) {
    case "PENDING":
      // Step 5 lockPayments: CONFIRMING / UNKNOWN / SUCCEEDED payment or a CONFIRMING hold ⇒ "needs_review". [코드]
      if (has("CONFIRMING") || has("UNKNOWN")) out.push("pending_with_confirm_started_payment");
      if (has("SUCCEEDED")) out.push("pending_with_succeeded_payment");
      if (count("CONFIRMING") > 0) out.push("pending_with_confirming_hold");
      break;
    case "PAYMENT_CONFIRMING":
      if (inFlight.length !== 1 || inFlight[0].status !== "CONFIRMING") out.push("confirming_order_without_confirming_payment");
      if (!allHolds("CONFIRMING")) out.push("confirming_order_with_unprotected_holds");
      if (order.confirmProtectedUntil === null) out.push("confirming_order_without_protection_window");
      break;
    case "PAYMENT_UNKNOWN":
      if (inFlight.length !== 1 || inFlight[0].status !== "UNKNOWN") out.push("unknown_order_without_unknown_payment");
      if (!allHolds("CONFIRMING")) out.push("unknown_order_with_unprotected_holds");
      break;
    case "PAID": {
      const confirmed = payments.find((p) => p.id === order.confirmedPaymentId);
      if (!confirmed || confirmed.status !== "SUCCEEDED" || confirmed.role !== "PRIMARY") out.push("paid_order_without_primary_payment");
      if (inFlight.length > 0) out.push("paid_order_with_in_flight_payment");
      if (!allHolds("CONVERTED")) out.push("paid_order_with_unconverted_holds");
      break;
    }
    case "REVIEW_REQUIRED":
      // D-014: only while seats are protected or the payment result is unresolved. Holds may be CONFIRMING (Tx2
      // review path) or still ACTIVE (A-056: late approval of a FAILED payment keeps the holds as they were).
      if (live === 0 && !has("CONFIRMING") && !has("UNKNOWN")) out.push("review_order_without_protection");
      if (has("READY")) out.push("review_order_with_ready_payment");
      break;
    case "EXPIRED":
    case "CANCELED":
    case "UNFULFILLED":
    case "REFUNDED":
      if (live > 0) out.push("closed_order_with_live_hold");
      if (inFlight.length > 0) out.push("closed_order_with_in_flight_payment");
      break;
  }
  return out;
}

// ───────────────────────────── 4. user-facing guards (payment start, cancel) ─────────────────────────────

export type UserActionRejection = "PAYMENT_IN_PROGRESS" | "INVALID_STATE_TRANSITION" | "HOLD_EXPIRED" | "INCONSISTENT_STATE";

/**
 * May a NEW payment attempt be started for this order? (API §4.6, A-017, User Flow 1.8)
 * Returns the READY attempt to cancel in the same transaction, if any. The minimum remaining hold time (Q-011) is
 * NOT decided here — the payment-start unit adds it once approved.
 */
export function canStartPayment(
  order: OrderSnapshot,
  payments: readonly PaymentSnapshot[],
  holds: readonly HoldSnapshot[],
  now: Date,
): { ok: true; cancelReady: string[] } | Rejection<UserActionRejection> {
  if (PAYMENT_CONFIRM_STARTED.some((s) => payments.some((p) => p.status === s)) || ORDER_SEATS_PROTECTED.includes(order.status))
    return { ok: false, reason: "PAYMENT_IN_PROGRESS" };
  if (order.status !== "PENDING") return { ok: false, reason: "INVALID_STATE_TRANSITION" };
  if (orderPaymentInconsistencies(order, payments, holds).length > 0) return { ok: false, reason: "INCONSISTENT_STATE" };
  if (now.getTime() >= order.holdExpiresAt.getTime()) return { ok: false, reason: "HOLD_EXPIRED" };
  if (holds.length === 0 || !holds.every((h) => h.status === "ACTIVE")) return { ok: false, reason: "INCONSISTENT_STATE" };
  return { ok: true, cancelReady: payments.filter((p) => p.status === "READY").map((p) => p.id) };
}

/**
 * May the buyer cancel? Mirrors Step 5 cancelOrder (order-lifecycle.ts) so the payment domain can never disagree with
 * it: CONFIRMING/UNKNOWN/REVIEW_REQUIRED ⇒ PAYMENT_IN_PROGRESS; PAID/UNFULFILLED/REFUNDED ⇒ INVALID_STATE_TRANSITION;
 * CANCELED/EXPIRED ⇒ idempotent (nothing to do); PENDING with a confirm-started/succeeded payment or a CONFIRMING hold
 * ⇒ PAYMENT_IN_PROGRESS. [코드]
 */
export function canCancelByUser(
  order: OrderSnapshot,
  payments: readonly PaymentSnapshot[],
  holds: readonly HoldSnapshot[],
): { ok: true; alreadyEnded: boolean } | Rejection<UserActionRejection> {
  if (order.status === "CANCELED" || order.status === "EXPIRED") return { ok: true, alreadyEnded: true };
  if (ORDER_SEATS_PROTECTED.includes(order.status)) return { ok: false, reason: "PAYMENT_IN_PROGRESS" };
  if (order.status !== "PENDING") return { ok: false, reason: "INVALID_STATE_TRANSITION" };
  if (payments.some((p) => p.status === "CONFIRMING" || p.status === "UNKNOWN" || p.status === "SUCCEEDED") || holds.some((h) => h.status === "CONFIRMING"))
    return { ok: false, reason: "PAYMENT_IN_PROGRESS" };
  return { ok: true, alreadyEnded: false };
}

/** Holds of an order in these states are never released by expiry, cancellation, Tx3 or a missing PG answer. */
export function seatsProtected(order: OrderSnapshot): boolean {
  return ORDER_SEATS_PROTECTED.includes(order.status);
}

// ───────────────────────────── 5. Tx1 — confirm entry (DATABASE §11.6) ─────────────────────────────

export interface ReturnedAuthentication {
  /** Toss `orderId` from the success URL. */
  merchantPaymentRef: string;
  /** Toss `paymentKey` from the success URL — stored by Tx1 and committed BEFORE confirm (ARCHITECTURE §6.2). */
  providerPaymentId: string;
  /** Toss `amount` from the success URL. Compared, never used as the charge amount. */
  amount: bigint;
}

export type Tx1Rejection =
  | "PAYMENT_NOT_READY" //   stale / replayed / replaced attempt: confirm is never called, nothing changes
  | "ORDER_NOT_PENDING" //   order moved on (expired, canceled, already confirming)
  | "REFERENCE_MISMATCH" //  return orderId ≠ this attempt's merchant reference
  | "RETURN_AMOUNT_MISMATCH" // browser-supplied return amount ≠ DB requested amount: NOT evidence (A-055)
  | "HOLD_EXPIRED" //        now ≥ hold_expires_at (D-002)
  | "HOLDS_NOT_ACTIVE" //    a hold is missing or not ACTIVE
  | "INCONSISTENT_STATE";

/**
 * What the caller does with a rejected return (§11.6 step 3 as amended by A-055). Never a provider call.
 *   NO_CHANGE     write nothing at all (payment, order, holds, other attempts) — the request is simply refused
 *   EXPIRE_ORDER  run Step 5 expireOrder in its own transaction (it cancels the READY attempt itself)
 */
export type Tx1Disposition = { kind: "NO_CHANGE" } | { kind: "EXPIRE_ORDER" };

export interface Tx1Plan {
  ok: true;
  payment: PlannedTransition<PaymentStatus> & { providerPaymentId: string };
  order: PlannedTransition<OrderStatus> & { confirmProtectedUntil: Date };
  holds: PlannedTransition<HoldStatus>[];
}

/**
 * Tx1 decision. `now` must be the DB time read in the same transaction (A-023); the caller should also keep the
 * `hold_expires_at > now()` comparison in SQL so the two cannot disagree.
 */
export function planTx1(
  order: OrderSnapshot,
  payment: PaymentSnapshot,
  allPayments: readonly PaymentSnapshot[],
  holds: readonly HoldSnapshot[],
  returned: ReturnedAuthentication,
  now: Date,
): Tx1Plan | (Rejection<Tx1Rejection> & { disposition: Tx1Disposition }) {
  const reject = (reason: Tx1Rejection, disposition: Tx1Disposition) => ({ ok: false as const, reason, disposition });
  if (payment.status !== "READY") return reject("PAYMENT_NOT_READY", { kind: "NO_CHANGE" });
  if (order.status !== "PENDING") return reject("ORDER_NOT_PENDING", { kind: "NO_CHANGE" });
  if (returned.merchantPaymentRef !== payment.merchantPaymentRef) return reject("REFERENCE_MISMATCH", { kind: "NO_CHANGE" });
  if (orderPaymentInconsistencies(order, allPayments, holds).length > 0) return reject("INCONSISTENT_STATE", { kind: "NO_CHANGE" });
  // DB amounts disagree (impossible under payments_order_total_fk) → never act.
  if (payment.requestedAmount !== order.totalAmount) return reject("INCONSISTENT_STATE", { kind: "NO_CHANGE" });
  // A-055: the browser value is compared, never trusted, never used as evidence. Checked BEFORE expiry so a forged
  // request cannot even trigger the expiry path; the genuine return (or the expiry job) proceeds normally.
  if (returned.amount !== payment.requestedAmount) return reject("RETURN_AMOUNT_MISMATCH", { kind: "NO_CHANGE" });
  if (now.getTime() >= order.holdExpiresAt.getTime()) return reject("HOLD_EXPIRED", { kind: "EXPIRE_ORDER" });
  if (holds.length === 0 || !holds.every((h) => h.status === "ACTIVE")) return reject("HOLDS_NOT_ACTIVE", { kind: "NO_CHANGE" });
  if (payment.providerPaymentId !== null && payment.providerPaymentId !== returned.providerPaymentId)
    return reject("REFERENCE_MISMATCH", { kind: "NO_CHANGE" });
  return {
    ok: true,
    payment: { id: payment.id, from: "READY", to: "CONFIRMING", providerPaymentId: returned.providerPaymentId },
    order: { id: order.id, from: "PENDING", to: "PAYMENT_CONFIRMING", confirmProtectedUntil: new Date(now.getTime() + CONFIRM_PROTECTION_MS) },
    holds: holds.map((h) => ({ id: h.id, from: "ACTIVE" as const, to: "CONFIRMING" as const })),
  };
}

// ───────────────────────────── 6. Tx3 — protection elapsed (DATABASE §11.6) ─────────────────────────────

export type Tx3Result =
  | { ok: true; payment: PlannedTransition<PaymentStatus>; order: PlannedTransition<OrderStatus> }
  | Rejection<"NOT_CONFIRMING" | "NOT_DUE" | "INCONSISTENT_STATE">;

/** CONFIRMING → UNKNOWN after the 3-minute window. Holds stay CONFIRMING; nothing is failed or released (D-003). */
export function planTx3(order: OrderSnapshot, payment: PaymentSnapshot, allPayments: readonly PaymentSnapshot[], holds: readonly HoldSnapshot[], now: Date): Tx3Result {
  if (order.status !== "PAYMENT_CONFIRMING" || payment.status !== "CONFIRMING") return { ok: false, reason: "NOT_CONFIRMING" };
  if (orderPaymentInconsistencies(order, allPayments, holds).length > 0) return { ok: false, reason: "INCONSISTENT_STATE" };
  if (order.confirmProtectedUntil === null || now.getTime() < order.confirmProtectedUntil.getTime()) return { ok: false, reason: "NOT_DUE" };
  return {
    ok: true,
    payment: { id: payment.id, from: "CONFIRMING", to: "UNKNOWN" },
    order: { id: order.id, from: "PAYMENT_CONFIRMING", to: "PAYMENT_UNKNOWN" },
  };
}

// ───────────────────────────── 7. failure — only with evidence (A-031, D-003) ─────────────────────────────

/**
 * What can justify FAILED. Anything else (timeout, transport error, 5xx, 429, NOT_FOUND, UNREADABLE, REPORTED
 * READY/AUTH_ONLY, the 3-minute window elapsing) is NOT evidence and is refused.
 *   PROVIDER_DECLINED  confirm answered DECLINED                                          [채택 A-031, §11.6 Tx2]
 *   PROVIDER_REPORTED  lookup reported ABORTED / EXPIRED                                  [채택 A-031 — its meaning
 *                      for a 결제창형 paymentKey lookup of an unapproved payment is unconfirmed, SBX-06/07]
 *   ADMIN_EVIDENCE     PG admin-console proof (Q-005)                                     [미결정 → refused]
 */
export type FailureEvidence =
  | { kind: "PROVIDER_DECLINED"; code: string }
  | { kind: "PROVIDER_REPORTED"; state: ReportedPaymentState }
  | { kind: "ADMIN_EVIDENCE" };

export type FailureRejection = "NOT_CONFIRM_STARTED" | "NOT_EVIDENCE" | "POLICY_UNDECIDED" | "INCONSISTENT_STATE";

export interface FailurePlan {
  ok: true;
  payment: PlannedTransition<PaymentStatus>;
  order: PlannedTransition<OrderStatus>;
  holds: PlannedTransition<HoldStatus>[];
  /** Seats to give back to the quota (counted_seats -= n) — only when the hold time is over. */
  releaseQuotaSeats: number;
}

export function planFailure(
  order: OrderSnapshot,
  payment: PaymentSnapshot,
  allPayments: readonly PaymentSnapshot[],
  holds: readonly HoldSnapshot[],
  evidence: FailureEvidence,
  now: Date,
): FailurePlan | Rejection<FailureRejection> {
  if (!PAYMENT_CONFIRM_STARTED.includes(payment.status) || (order.status !== "PAYMENT_CONFIRMING" && order.status !== "PAYMENT_UNKNOWN"))
    return { ok: false, reason: "NOT_CONFIRM_STARTED" };
  if (evidence.kind === "ADMIN_EVIDENCE") return { ok: false, reason: "POLICY_UNDECIDED", detail: "Q-005" };
  if (evidence.kind === "PROVIDER_REPORTED" && evidence.state !== "ABORTED" && evidence.state !== "EXPIRED")
    return { ok: false, reason: "NOT_EVIDENCE", detail: evidence.state };
  if (orderPaymentInconsistencies(order, allPayments, holds).length > 0) return { ok: false, reason: "INCONSISTENT_STATE" };
  const holdRemains = now.getTime() < order.holdExpiresAt.getTime();
  return {
    ok: true,
    payment: { id: payment.id, from: payment.status, to: "FAILED" },
    order: { id: order.id, from: order.status, to: holdRemains ? "PENDING" : "EXPIRED" },
    holds: holds.map((h) => ({ id: h.id, from: "CONFIRMING" as const, to: holdRemains ? ("ACTIVE" as const) : ("EXPIRED" as const) })),
    releaseQuotaSeats: holdRemains ? 0 : holds.length,
  };
}

// ───────────────────────────── 8. approval — sell, review or refuse (Tx2, §11.6–§11.7) ─────────────────────────────

/** Allow-list in force when the attempt was created (A-030: "결제 시작 시점의 설정"). Configuration is a later unit. */
export interface MethodAllowList {
  card: boolean;
  /** Normalised card issuer codes allowed (D-012: approved issuers only). */
  cardCompanies: readonly string[];
  /** NAZIR easy-pay values allowed (D-011 + Q-017 2026-12-01: KAKAOPAY, TOSSPAY, NAVERPAY — per configuration). */
  easyPayProviders: readonly string[];
}

export interface ApprovalPolicy {
  allowList: MethodAllowList;
  /**
   * H2 (user decision 2026-11-28): the merchant ids (Toss `mId`) this environment accepts — TOSS_EXPECTED_MIDS, or an
   * explicitly injected list for Mock / tests. A sale requires an exact match. Empty = not configured: nothing is sold
   * and nothing is written (fail-closed). A reported id outside the list is refused the same way.
   */
  expectedMerchantIds: readonly string[];
}

/** review_cases.case_type values that exist (src/server/db/constants.ts). */
export type ReviewCaseType = "AMOUNT_MISMATCH" | "DISALLOWED_METHOD" | "UNFULFILLABLE_APPROVAL" | "EXCESS_PAYMENT" | "APPROVAL_EVIDENCE_INCOMPLETE" | "PAYMENT_UNKNOWN_PROLONGED";

/**
 * Severity of the case types the payment domain opens, where a rule exists. null = not decided: the case row is NOT
 * written (severity is NOT NULL and must not be guessed) — the payment evidence and the order transition still are.
 *   EXCESS_PAYMENT / APPROVAL_EVIDENCE_INCOMPLETE: CRITICAL (user decisions 2026-11-28)
 *   UNFULFILLABLE_APPROVAL: CRITICAL (DATABASE §11.7)
 *   AMOUNT_MISMATCH, DISALLOWED_METHOD (incl. M3): CRITICAL (D5, user decision 2026-11-29)
 *   PAYMENT_UNKNOWN_PROLONGED: CRITICAL (Recovery Worker, 2026-11-29 — seats are held and money may have moved)
 */
export const REVIEW_CASE_SEVERITY: Readonly<Record<ReviewCaseType, "CRITICAL" | null>> = {
  EXCESS_PAYMENT: "CRITICAL",
  APPROVAL_EVIDENCE_INCOMPLETE: "CRITICAL",
  UNFULFILLABLE_APPROVAL: "CRITICAL",
  AMOUNT_MISMATCH: "CRITICAL",
  DISALLOWED_METHOD: "CRITICAL",
  PAYMENT_UNKNOWN_PROLONGED: "CRITICAL",
};

export type ReviewReason =
  | "AMOUNT_MISMATCH" //          approved ≠ requested ≠ order total, or currency ≠ KRW        [채택 A-032, §11.6]
  | "DISALLOWED_METHOD" //        method / issuer / easy-pay provider not allowed              [채택 A-030, A-034]
  | "METHOD_MISMATCH" //          approved method ≠ the attempt's requested method              [정책 M3, A-030 (4)]
  | "EVIDENCE_INCOMPLETE" //      unmapped fields, no PG transaction id, no merchant id         [정책 H3 / M4]
  | "UNFULFILLABLE" //            holds/seats cannot be converted                               [채택 §11.7 3]
  | "ORDER_ALREADY_SETTLED" //    order already confirmed / closed: approval is EXCESS          [채택 §11.7, §12.1]
  | "LATE_APPROVAL_AFTER_FAILURE" // FAILED payment of a PENDING order approved after all      [정책 A-056]
  | "LATE_APPROVAL_AFTER_CANCEL"; // CANCELED attempt of a PENDING order approved after all     [정책 2026-11-28, A-056 행의 별도 결정]

export interface SalePlan {
  kind: "SELL";
  payment: PlannedTransition<PaymentStatus> & { role: "PRIMARY" };
  order: PlannedTransition<OrderStatus>;
  holds: PlannedTransition<HoldStatus>[];
  seats: (PlannedTransition<SeatStatus> & { soldOrderItemId: string })[];
  /** One ISSUED ticket per order item (tickets.order_item_id UNIQUE). */
  ticketsFor: { orderItemId: string; sessionSeatId: string }[];
  /** The DB columns of the A-042 single approval UPDATE (status/role/amount/at/method/raw/issuer/easy-pay/txn/key). */
  approvalColumns: ApprovalColumns;
}

export interface ReviewPlan {
  kind: "REVIEW";
  reasons: ReviewReason[];
  /** First of `caseTypes` (priority order), or null when none applies. */
  caseType: ReviewCaseType | null;
  /** Every case type the reasons call for, in priority order (one row per type, each with its own dedupe key). */
  caseTypes: ReviewCaseType[];
  payment: PlannedTransition<PaymentStatus> & { role: "EXCESS" };
  /** null = the order keeps its status (already PAID / REVIEW_REQUIRED / closed). Holds are never touched here. */
  order: PlannedTransition<OrderStatus> | null;
  /**
   * READY attempts of the same order to cancel in the same transaction (A-056 path only): a REVIEW_REQUIRED order can
   * never pass Tx1 again, and a READY row would keep the order's in-flight slot. [추론 — no money involved, A-001]
   */
  cancelReady: string[];
  approvalColumns: ApprovalColumns;
}

export type ApprovalRefusal =
  | "ALREADY_APPLIED" //          this payment is already SUCCEEDED — idempotent re-entry, write nothing
  | "WRONG_PAYMENT" //            approval is for another paymentKey / merchant reference: never recorded here
  | "UNRECORDABLE_APPROVAL" //    the DB cannot store it (e.g. DISALLOWED method without a raw label) — escalate
  | "PAYMENT_STATE_NOT_APPROVABLE"
  | "MERCHANT_ID_UNVERIFIED" //   H2: no allowlist configured (detail "unconfigured") or a reported mId outside it
  //                              ("mismatch") — fail-closed: nothing is sold and nothing is written
  | "INCONSISTENT_STATE";

export type ApprovalDecision = SalePlan | ReviewPlan | (Rejection<ApprovalRefusal> & { kind: "REFUSE" });

export interface ApprovalColumns {
  approved_amount: bigint;
  approved_at: Date;
  pg_transaction_id: string | null;
  provider_payment_id: string;
  method_type: "CARD" | "EASY_PAY" | "OTHER";
  provider_method_raw: string | null;
  card_company: string | null;
  easy_pay_provider: string | null;
}

/**
 * Bridges the provider contract (`methodRaw`) and the Step 2 column helper (`rawMethod`, payment-method.ts) without
 * changing either. Returns null when the approval cannot be stored at all (A-038: SUCCEEDED needs approved_at;
 * A-039: OTHER needs the raw label) — the caller must escalate instead of writing a partial approval (A-042).
 */
export function approvalColumnsFor(approved: NormalizedApprovedPayment): ApprovalColumns | null {
  if (approved.approvedAt === null) return null;
  let method: ReturnType<typeof paymentApprovalMethodColumns>;
  try {
    method = paymentApprovalMethodColumns({
      methodType: approved.methodType,
      rawMethod: approved.methodRaw,
      cardCompany: approved.cardCompany,
      easyPayProvider: approved.easyPayProvider,
    });
  } catch (e) {
    if (e instanceof PaymentMethodError) return null;
    throw e;
  }
  return {
    approved_amount: approved.approvedAmount,
    approved_at: approved.approvedAt,
    pg_transaction_id: approved.pgTransactionId,
    provider_payment_id: approved.providerPaymentId,
    ...method,
  };
}

function methodAllowed(a: NormalizedApprovedPayment, allow: MethodAllowList): boolean {
  if (a.methodType === "CARD") return allow.card && a.cardCompany !== null && allow.cardCompanies.includes(a.cardCompany);
  if (a.methodType === "EASY_PAY") return a.easyPayProvider !== null && allow.easyPayProviders.includes(a.easyPayProvider);
  return false;
}

/**
 * Tx2 decision for an approval the provider reported (confirm APPROVED or lookup APPROVED).
 * `seats` are the session_seats of the order's items, read FOR UPDATE in id order (§13.2 step 5) — pass them so the
 * sale check (§11.7 step 3) is part of the same decision.
 * Order of precedence: wrong payment → idempotent → not approvable → cannot record → EXCESS of a settled order →
 * review reasons → sale. A sale requires: no unmapped field, verified MID, amounts equal, allowed method, all holds
 * CONFIRMING and all seats AVAILABLE with no owner.
 */
export function decideApproval(
  order: OrderSnapshot,
  payment: PaymentSnapshot,
  allPayments: readonly PaymentSnapshot[],
  holds: readonly HoldSnapshot[],
  seats: readonly SeatSnapshot[],
  approved: NormalizedApprovedPayment,
  policy: ApprovalPolicy,
): ApprovalDecision {
  const refuse = (reason: ApprovalRefusal, detail?: string): ApprovalDecision => ({ kind: "REFUSE", ok: false, reason, detail });

  // Toss lookup checks only the paymentKey echo; the merchant reference is checked HERE (review item, unit 1).
  if (approved.merchantPaymentRef !== payment.merchantPaymentRef) return refuse("WRONG_PAYMENT", "merchant_ref");
  if (payment.providerPaymentId !== null && approved.providerPaymentId !== payment.providerPaymentId) return refuse("WRONG_PAYMENT", "payment_key");
  if (payment.status === "SUCCEEDED") return refuse("ALREADY_APPLIED");
  if (payment.status === "READY") return refuse("PAYMENT_STATE_NOT_APPROVABLE", "READY"); // confirm is never called before Tx1

  const columns = approvalColumnsFor(approved);
  if (columns === null) return refuse("UNRECORDABLE_APPROVAL");

  const late = payment.status === "FAILED" || payment.status === "CANCELED";
  const orderOpen = order.status === "PAYMENT_CONFIRMING" || order.status === "PAYMENT_UNKNOWN";

  // A-056 (FAILED) and the separate 2026-11-28 decision (CANCELED): a late approval of an attempt of a PENDING order →
  // EXCESS + order REVIEW_REQUIRED, holds untouched, other READY attempts canceled.
  if (late && order.status === "PENDING" && order.confirmedPaymentId === null) {
    if (orderPaymentInconsistencies(order, allPayments, holds).length > 0) return refuse("INCONSISTENT_STATE");
    const reason: ReviewReason = payment.status === "FAILED" ? "LATE_APPROVAL_AFTER_FAILURE" : "LATE_APPROVAL_AFTER_CANCEL";
    return {
      kind: "REVIEW",
      reasons: [reason],
      caseType: reviewCaseTypeFor([reason]),
      caseTypes: reviewCaseTypesFor([reason]),
      payment: { id: payment.id, from: payment.status, to: "SUCCEEDED", role: "EXCESS" },
      order: { id: order.id, from: "PENDING", to: "REVIEW_REQUIRED" },
      cancelReady: allPayments.filter((p) => p.id !== payment.id && p.status === "READY").map((p) => p.id),
      approvalColumns: columns,
    };
  }

  // An approval for an order that is not waiting for this payment can only be EXCESS (§11.7 last paragraph, §12.1 note).
  // PAID (PAY-16), closed orders, and late attempts of orders that moved on; the order is left as it is.
  if (late || !orderOpen || order.confirmedPaymentId !== null) {
    return {
      kind: "REVIEW",
      reasons: ["ORDER_ALREADY_SETTLED"],
      caseType: "EXCESS_PAYMENT",
      caseTypes: ["EXCESS_PAYMENT"],
      payment: { id: payment.id, from: payment.status, to: "SUCCEEDED", role: "EXCESS" },
      order: null,
      cancelReady: [],
      approvalColumns: columns,
    };
  }
  if (orderPaymentInconsistencies(order, allPayments, holds).length > 0) return refuse("INCONSISTENT_STATE");

  const reasons: ReviewReason[] = [];
  if (approved.approvedAmount !== payment.requestedAmount || payment.requestedAmount !== order.totalAmount || approved.currency !== "KRW")
    reasons.push("AMOUNT_MISMATCH");
  // H2: the merchant must be verifiable before anything is recorded on the normal path (fail-closed, no write).
  if (policy.expectedMerchantIds.length === 0) return refuse("MERCHANT_ID_UNVERIFIED", "unconfigured");
  if (approved.merchantId !== null && !policy.expectedMerchantIds.includes(approved.merchantId)) return refuse("MERCHANT_ID_UNVERIFIED", "mismatch");
  if (!methodAllowed(approved, policy.allowList)) reasons.push("DISALLOWED_METHOD");
  else if (approved.methodType !== payment.requestedMethodType) reasons.push("METHOD_MISMATCH");
  if (evidenceGaps(approved).length > 0) reasons.push("EVIDENCE_INCOMPLETE");

  const bySeat = new Map(seats.map((s) => [s.id, s]));
  const sellable =
    holds.length > 0 &&
    holds.every((h) => {
      const s = bySeat.get(h.sessionSeatId);
      return h.status === "CONFIRMING" && s !== undefined && s.status === "AVAILABLE" && s.soldOrderItemId === null;
    });
  if (!sellable) reasons.push("UNFULFILLABLE");

  if (reasons.length > 0) {
    return {
      kind: "REVIEW",
      reasons,
      caseType: reviewCaseTypeFor(reasons),
      caseTypes: reviewCaseTypesFor(reasons),
      payment: { id: payment.id, from: payment.status, to: "SUCCEEDED", role: "EXCESS" },
      order: { id: order.id, from: order.status, to: "REVIEW_REQUIRED" },
      cancelReady: [],
      approvalColumns: columns,
    };
  }
  return {
    kind: "SELL",
    payment: { id: payment.id, from: payment.status, to: "SUCCEEDED", role: "PRIMARY" },
    order: { id: order.id, from: order.status, to: "PAID" },
    holds: holds.map((h) => ({ id: h.id, from: "CONFIRMING" as const, to: "CONVERTED" as const })),
    seats: holds.map((h) => ({ id: h.sessionSeatId, from: "AVAILABLE" as const, to: "SOLD" as const, soldOrderItemId: h.orderItemId })),
    ticketsFor: holds.map((h) => ({ orderItemId: h.orderItemId, sessionSeatId: h.sessionSeatId })),
    approvalColumns: columns,
  };
}

/**
 * Picks an EXISTING case type. UNFULFILLABLE first (seats at risk, CRITICAL in §11.7), then amount, then method.
 * Unmapped evidence / MID problems alone have no case type yet → null (decision needed; a new type needs a CHECK
 * change, i.e. a migration — not done in this unit).
 */
export function reviewCaseTypeFor(reasons: readonly ReviewReason[]): ReviewCaseType | null {
  return reviewCaseTypesFor(reasons)[0] ?? null;
}

/** All case types for the reasons, priority order: seats at risk, amount, method, evidence, excess. */
export function reviewCaseTypesFor(reasons: readonly ReviewReason[]): ReviewCaseType[] {
  const out: ReviewCaseType[] = [];
  if (reasons.includes("UNFULFILLABLE")) out.push("UNFULFILLABLE_APPROVAL");
  if (reasons.includes("AMOUNT_MISMATCH")) out.push("AMOUNT_MISMATCH");
  if (reasons.includes("DISALLOWED_METHOD") || reasons.includes("METHOD_MISMATCH")) out.push("DISALLOWED_METHOD");
  if (reasons.includes("EVIDENCE_INCOMPLETE")) out.push("APPROVAL_EVIDENCE_INCOMPLETE");
  // EXCESS_PAYMENT = "확정에 쓰이지 않은 승인 결제" (DATABASE §7.1 EXCESS, §11.7, user decision 2026-11-28).
  if (reasons.includes("ORDER_ALREADY_SETTLED") || reasons.includes("LATE_APPROVAL_AFTER_FAILURE") || reasons.includes("LATE_APPROVAL_AFTER_CANCEL"))
    out.push("EXCESS_PAYMENT");
  return out;
}

/** Provider-neutral field names an evidence gap may name (fixed vocabulary — never values). */
const EVIDENCE_FIELDS = ["approvedAt", "pgTransactionId", "merchantId", "method", "cardCompany", "easyPayProvider", "approvedAmount", "currency"] as const;
export type EvidenceGap = `${(typeof EVIDENCE_FIELDS)[number] | "other"}:${"missing" | "unknown_value" | "invalid_format" | "unrecordable"}`;

/**
 * H3 / M4: fixed internal codes for what is missing or unusable in an approval — the only content of an
 * APPROVAL_EVIDENCE_INCOMPLETE case's detail (no provider payload, no personal data, no secrets).
 */
export function evidenceGaps(a: NormalizedApprovedPayment): EvidenceGap[] {
  const out = new Set<EvidenceGap>();
  for (const u of a.unmapped) out.add(`${(EVIDENCE_FIELDS as readonly string[]).includes(u.field) ? (u.field as (typeof EVIDENCE_FIELDS)[number]) : "other"}:${u.reason}`);
  const has = (f: string) => [...out].some((g) => g.startsWith(`${f}:`));
  if (a.approvedAt === null && !has("approvedAt")) out.add("approvedAt:missing");
  if (a.pgTransactionId === null && !has("pgTransactionId")) out.add("pgTransactionId:missing");
  if (a.merchantId === null && !has("merchantId")) out.add("merchantId:missing");
  if (a.methodType === "DISALLOWED" && a.methodRaw === null && !has("method")) out.add("method:unrecordable");
  return [...out].sort();
}
