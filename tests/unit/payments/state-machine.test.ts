/**
 * Payment state machine (Step 6 unit 2) — pure decisions, no DB. TEST_PLAN §7.2 (SM-*).
 */
import { describe, expect, it } from "vitest";
import { ACTIVE_ORDER_STATUS, HOLD_STATUS, IN_PROGRESS_PAYMENT_STATUS, LIVE_HOLD_STATUS, ORDER_STATUS, PAYMENT_STATUS } from "@/server/db/constants";
import type { NormalizedApprovedPayment } from "@/server/payments/providers/types";
import {
  CONFIRM_PROTECTION_MS,
  HOLD_EDGES,
  ORDER_EDGES,
  ORDER_SEATS_PROTECTED,
  PAYMENT_EDGES,
  PAYMENT_IN_FLIGHT,
  approvalColumnsFor,
  canCancelByUser,
  canStartPayment,
  checkHoldTransition,
  checkOrderTransition,
  checkPaymentTransition,
  decideApproval,
  orderPaymentInconsistencies,
  planFailure,
  planTx1,
  planTx3,
  reviewCaseTypeFor,
  reviewCaseTypesFor,
  evidenceGaps,
  REVIEW_CASE_SEVERITY,
  seatsProtected,
  type ApprovalPolicy,
  type HoldSnapshot,
  type HoldStatus,
  type OrderSnapshot,
  type OrderStatus,
  type PaymentSnapshot,
  type PaymentStatus,
  type SalePlan,
  type ReviewPlan,
  type SeatSnapshot,
} from "@/server/payments/state-machine";

const NOW = new Date("2026-11-27T12:00:00.000Z");
const at = (ms: number) => new Date(NOW.getTime() + ms);
const TOTAL = BigInt(140000);

function order(over: Partial<OrderSnapshot> = {}): OrderSnapshot {
  return { id: "o1", status: "PENDING", totalAmount: TOTAL, holdExpiresAt: at(5 * 60_000), confirmProtectedUntil: null, confirmedPaymentId: null, ...over };
}
function payment(over: Partial<PaymentSnapshot> = {}): PaymentSnapshot {
  return {
    id: "p1",
    status: "READY",
    role: null,
    merchantPaymentRef: "nzp_ref_000001",
    providerPaymentId: null,
    requestedAmount: TOTAL,
    requestedMethodType: "CARD",
    ...over,
  };
}
function holds(status: HoldStatus, n = 2): HoldSnapshot[] {
  return Array.from({ length: n }, (_, i) => ({ id: `h${i + 1}`, orderItemId: `i${i + 1}`, sessionSeatId: `s${i + 1}`, status }));
}
function seats(n = 2, over: Partial<SeatSnapshot> = {}): SeatSnapshot[] {
  return Array.from({ length: n }, (_, i) => ({ id: `s${i + 1}`, status: "AVAILABLE" as const, soldOrderItemId: null, ...over }));
}
function approved(over: Partial<NormalizedApprovedPayment> = {}): NormalizedApprovedPayment {
  return {
    providerPaymentId: "pk_1",
    merchantPaymentRef: "nzp_ref_000001",
    merchantId: "nazir_mid",
    approvedAmount: TOTAL,
    currency: "KRW",
    approvedAt: NOW,
    pgTransactionId: "tx_1",
    methodType: "CARD",
    methodRaw: "카드",
    cardCompany: "SHINHAN",
    easyPayProvider: null,
    unmapped: [],
    ...over,
  };
}
const POLICY: ApprovalPolicy = {
  allowList: { card: true, cardCompanies: ["SHINHAN", "KOOKMIN"], easyPayProviders: ["TOSSPAY", "NAVERPAY"] },
  expectedMerchantIds: ["nazir_mid"],
};
/** A confirming order, as Tx1 leaves it. */
function confirming(status: "PAYMENT_CONFIRMING" | "PAYMENT_UNKNOWN" = "PAYMENT_CONFIRMING") {
  const p = payment({ status: status === "PAYMENT_CONFIRMING" ? "CONFIRMING" : "UNKNOWN", providerPaymentId: "pk_1" });
  return { o: order({ status, confirmProtectedUntil: at(3 * 60_000) }), p, all: [p], h: holds("CONFIRMING") };
}

// ───────────────────────────── vocabularies ─────────────────────────────

describe("SM-00 vocabularies agree with the DB constants (Step 2/5)", () => {
  it("every status used by the tables exists in src/server/db/constants.ts", () => {
    for (const e of PAYMENT_EDGES) expect(PAYMENT_STATUS).toEqual(expect.arrayContaining([e.from, e.to]));
    for (const e of ORDER_EDGES) expect(ORDER_STATUS).toEqual(expect.arrayContaining([e.from, e.to]));
    for (const e of HOLD_EDGES) expect(HOLD_STATUS).toEqual(expect.arrayContaining([e.from, e.to]));
    expect([...PAYMENT_IN_FLIGHT]).toEqual([...IN_PROGRESS_PAYMENT_STATUS]);
  });
  it("seat-protecting orders are active orders (D-014) and keep live holds", () => {
    for (const s of ORDER_SEATS_PROTECTED) expect(ACTIVE_ORDER_STATUS).toContain(s);
    expect(LIVE_HOLD_STATUS).toContain("CONFIRMING");
  });
});

// ───────────────────────────── single-entity transitions ─────────────────────────────

describe("SM-01 payment transitions (DATABASE §12.2)", () => {
  it.each(PAYMENT_EDGES.flatMap((e) => e.roles.map((r) => [e.from, e.to, e.event, r] as const)))("%s → %s via %s (role %s) is allowed", (f, t, ev, r) => {
    expect(checkPaymentTransition(f, t, ev, r)).toEqual({ ok: true });
  });

  it("every other pair of statuses is refused (exhaustive)", () => {
    const allowed = new Set(PAYMENT_EDGES.map((e) => `${e.from}>${e.to}`));
    for (const f of PAYMENT_STATUS)
      for (const t of PAYMENT_STATUS) {
        if (allowed.has(`${f}>${t}`)) continue;
        const r = checkPaymentTransition(f as PaymentStatus, t as PaymentStatus, "APPROVAL_CONFIRMED", "PRIMARY");
        expect(r.ok).toBe(false);
      }
  });

  it("SUCCEEDED is final: no outgoing transition at all (A-042)", () => {
    for (const t of PAYMENT_STATUS) expect(checkPaymentTransition("SUCCEEDED", t as PaymentStatus, "FAILURE_CONFIRMED").ok).toBe(false);
  });

  it("UNKNOWN cannot go back to READY/CONFIRMING or to CANCELED (no silent abandon)", () => {
    expect(checkPaymentTransition("UNKNOWN", "CANCELED", "ATTEMPT_ABANDONED")).toEqual({ ok: false, reason: "payment_transition_not_allowed:UNKNOWN->CANCELED" });
    expect(checkPaymentTransition("UNKNOWN", "READY", "ATTEMPT_ABANDONED").ok).toBe(false);
    expect(checkPaymentTransition("UNKNOWN", "CONFIRMING", "TX1_CONFIRM_START").ok).toBe(false);
  });

  it("CONFIRMING cannot be canceled (confirm may have reached the PG)", () => {
    expect(checkPaymentTransition("CONFIRMING", "CANCELED", "ATTEMPT_ABANDONED").ok).toBe(false);
  });

  it("roles: SUCCEEDED needs PRIMARY/EXCESS, a late approval only EXCESS, other transitions no role", () => {
    expect(checkPaymentTransition("CONFIRMING", "SUCCEEDED", "APPROVAL_CONFIRMED", null)).toEqual({ ok: false, reason: "payment_role_not_allowed:null" });
    expect(checkPaymentTransition("FAILED", "SUCCEEDED", "LATE_APPROVAL_FOUND", "PRIMARY")).toEqual({ ok: false, reason: "payment_role_not_allowed:PRIMARY" });
    expect(checkPaymentTransition("CANCELED", "SUCCEEDED", "LATE_APPROVAL_FOUND", "EXCESS")).toEqual({ ok: true });
    expect(checkPaymentTransition("READY", "CONFIRMING", "TX1_CONFIRM_START", "PRIMARY").ok).toBe(false);
  });

  it("the event must match the edge, and no-op transitions are refused", () => {
    expect(checkPaymentTransition("CONFIRMING", "FAILED", "PROTECTION_ELAPSED")).toEqual({ ok: false, reason: "payment_event_mismatch:PROTECTION_ELAPSED" });
    expect(checkPaymentTransition("READY", "READY", "TX1_CONFIRM_START")).toEqual({ ok: false, reason: "payment_no_change" });
  });
});

describe("SM-02 order transitions (payment subset of §12.1 + Step 5 exits)", () => {
  it.each(ORDER_EDGES.map((e) => [e.from, e.to, e.event] as const))("%s → %s via %s is allowed", (f, t, ev) => {
    expect(checkOrderTransition(f, t, ev)).toEqual({ ok: true });
  });
  it.each([
    ["PAYMENT_UNKNOWN", "CANCELED", "USER_CANCELED"],
    ["PAYMENT_CONFIRMING", "CANCELED", "USER_CANCELED"],
    ["PAYMENT_UNKNOWN", "EXPIRED", "HOLD_EXPIRED"],
    ["PAYMENT_CONFIRMING", "EXPIRED", "HOLD_EXPIRED"],
    ["PAYMENT_UNKNOWN", "PAYMENT_CONFIRMING", "TX1_CONFIRM_START"],
    ["EXPIRED", "PAID", "SALE_CONFIRMED"],
    ["CANCELED", "PAID", "SALE_CONFIRMED"],
    ["PAID", "PENDING", "FAILURE_HOLD_REMAINS"],
    ["REVIEW_REQUIRED", "PAID", "SALE_CONFIRMED"],
    ["PENDING", "PAID", "SALE_CONFIRMED"],
  ] as const)("%s → %s via %s is refused", (f, t, ev) => {
    expect(checkOrderTransition(f as OrderStatus, t as OrderStatus, ev).ok).toBe(false);
  });
});

describe("SM-03 hold transitions (§12.3)", () => {
  it.each(HOLD_EDGES.map((e) => [e.from, e.to] as const))("%s → %s is allowed", (f, t) => expect(checkHoldTransition(f, t)).toEqual({ ok: true }));
  it("terminal states never move; CONFIRMING never expires/releases except through the listed edges", () => {
    for (const f of ["CONVERTED", "RELEASED", "EXPIRED"] as const) for (const t of HOLD_STATUS) expect(checkHoldTransition(f, t as HoldStatus).ok).toBe(false);
    expect(checkHoldTransition("ACTIVE", "CONVERTED").ok).toBe(false);
  });
});

// ───────────────────────────── consistency ─────────────────────────────

describe("SM-04 order ↔ payment ↔ hold consistency", () => {
  it("consistent states report nothing", () => {
    const c = confirming();
    expect(orderPaymentInconsistencies(c.o, c.all, c.h)).toEqual([]);
    expect(orderPaymentInconsistencies(order(), [payment()], holds("ACTIVE"))).toEqual([]);
    const paid = payment({ status: "SUCCEEDED", role: "PRIMARY" });
    expect(orderPaymentInconsistencies(order({ status: "PAID", confirmedPaymentId: "p1" }), [paid], holds("CONVERTED"))).toEqual([]);
  });

  it.each<[string, OrderSnapshot, PaymentSnapshot[], HoldSnapshot[], string]>([
    ["PENDING + CONFIRMING payment (Step 5 needs_review)", order(), [payment({ status: "CONFIRMING" })], holds("ACTIVE"), "pending_with_confirm_started_payment"],
    ["PENDING + UNKNOWN payment", order(), [payment({ status: "UNKNOWN" })], holds("ACTIVE"), "pending_with_confirm_started_payment"],
    ["PENDING + SUCCEEDED payment", order(), [payment({ status: "SUCCEEDED", role: "EXCESS" })], holds("ACTIVE"), "pending_with_succeeded_payment"],
    ["PENDING + CONFIRMING hold", order(), [payment()], holds("CONFIRMING"), "pending_with_confirming_hold"],
    ["CONFIRMING order + READY payment", order({ status: "PAYMENT_CONFIRMING", confirmProtectedUntil: NOW }), [payment()], holds("CONFIRMING"), "confirming_order_without_confirming_payment"],
    ["CONFIRMING order + ACTIVE holds", order({ status: "PAYMENT_CONFIRMING", confirmProtectedUntil: NOW }), [payment({ status: "CONFIRMING" })], holds("ACTIVE"), "confirming_order_with_unprotected_holds"],
    ["CONFIRMING order without window", order({ status: "PAYMENT_CONFIRMING" }), [payment({ status: "CONFIRMING" })], holds("CONFIRMING"), "confirming_order_without_protection_window"],
    ["UNKNOWN order + CONFIRMING payment", order({ status: "PAYMENT_UNKNOWN", confirmProtectedUntil: NOW }), [payment({ status: "CONFIRMING" })], holds("CONFIRMING"), "unknown_order_without_unknown_payment"],
    ["UNKNOWN order + released holds", order({ status: "PAYMENT_UNKNOWN", confirmProtectedUntil: NOW }), [payment({ status: "UNKNOWN" })], holds("RELEASED"), "unknown_order_with_unprotected_holds"],
    ["PAID without PRIMARY", order({ status: "PAID", confirmedPaymentId: "p1" }), [payment({ status: "SUCCEEDED", role: "EXCESS" })], holds("CONVERTED"), "paid_order_without_primary_payment"],
    ["EXPIRED with live hold", order({ status: "EXPIRED" }), [payment({ status: "CANCELED" })], holds("ACTIVE"), "closed_order_with_live_hold"],
    ["CANCELED with READY payment", order({ status: "CANCELED" }), [payment()], holds("RELEASED"), "closed_order_with_in_flight_payment"],
    ["two in-flight payments", order(), [payment(), payment({ id: "p2" })], holds("ACTIVE"), "more_than_one_in_flight_payment"],
  ])("%s", (_n, o, p, h, expected) => {
    expect(orderPaymentInconsistencies(o, p, h)).toContain(expected);
  });
});

// ───────────────────────────── user-facing guards ─────────────────────────────

describe("SM-05 new payment and cancellation guards (UNKNOWN protection)", () => {
  it("UNKNOWN: no new payment, no cancellation, seats protected", () => {
    const c = confirming("PAYMENT_UNKNOWN");
    expect(canStartPayment(c.o, c.all, c.h, NOW)).toEqual({ ok: false, reason: "PAYMENT_IN_PROGRESS" });
    expect(canCancelByUser(c.o, c.all, c.h)).toEqual({ ok: false, reason: "PAYMENT_IN_PROGRESS" });
    expect(seatsProtected(c.o)).toBe(true);
  });

  it("UNKNOWN stays protected even after the hold time is long over (D-003)", () => {
    const c = confirming("PAYMENT_UNKNOWN");
    const late = at(24 * 60 * 60_000);
    expect(canStartPayment(c.o, c.all, c.h, late)).toEqual({ ok: false, reason: "PAYMENT_IN_PROGRESS" });
    expect(planTx3(c.o, c.p, c.all, c.h, late)).toEqual({ ok: false, reason: "NOT_CONFIRMING" });
  });

  it("CONFIRMING and REVIEW_REQUIRED are protected the same way", () => {
    const c = confirming();
    expect(canStartPayment(c.o, c.all, c.h, NOW).ok).toBe(false);
    expect(canCancelByUser(c.o, c.all, c.h)).toEqual({ ok: false, reason: "PAYMENT_IN_PROGRESS" });
    const r = order({ status: "REVIEW_REQUIRED", confirmProtectedUntil: NOW });
    expect(canStartPayment(r, [payment({ status: "SUCCEEDED", role: "EXCESS" })], holds("CONFIRMING"), NOW)).toEqual({ ok: false, reason: "PAYMENT_IN_PROGRESS" });
    expect(seatsProtected(r)).toBe(true);
  });

  it("PENDING + READY: a new attempt replaces the READY one in the same transaction (API §4.6)", () => {
    expect(canStartPayment(order(), [payment()], holds("ACTIVE"), NOW)).toEqual({ ok: true, cancelReady: ["p1"] });
    expect(canStartPayment(order(), [payment({ status: "FAILED" })], holds("ACTIVE"), NOW)).toEqual({ ok: true, cancelReady: [] });
  });

  it("PENDING past hold_expires_at → HOLD_EXPIRED (boundary: equal is expired)", () => {
    expect(canStartPayment(order({ holdExpiresAt: NOW }), [], holds("ACTIVE"), NOW)).toEqual({ ok: false, reason: "HOLD_EXPIRED" });
    expect(canStartPayment(order({ holdExpiresAt: at(1) }), [], holds("ACTIVE"), NOW).ok).toBe(true);
  });

  it("closed orders cannot start a payment; inconsistent PENDING is refused", () => {
    for (const s of ["PAID", "EXPIRED", "CANCELED", "UNFULFILLED", "REFUNDED"] as const)
      expect(canStartPayment(order({ status: s }), [], [], NOW)).toEqual({ ok: false, reason: "INVALID_STATE_TRANSITION" });
    expect(canStartPayment(order(), [payment({ status: "SUCCEEDED", role: "EXCESS" })], holds("ACTIVE"), NOW)).toEqual({ ok: false, reason: "INCONSISTENT_STATE" });
  });

  it("cancel mirrors Step 5 cancelOrder (order-lifecycle.ts)", () => {
    expect(canCancelByUser(order(), [payment()], holds("ACTIVE"))).toEqual({ ok: true, alreadyEnded: false });
    expect(canCancelByUser(order({ status: "CANCELED" }), [], [])).toEqual({ ok: true, alreadyEnded: true });
    expect(canCancelByUser(order({ status: "EXPIRED" }), [], [])).toEqual({ ok: true, alreadyEnded: true });
    for (const s of ["PAID", "UNFULFILLED", "REFUNDED"] as const) expect(canCancelByUser(order({ status: s }), [], [])).toEqual({ ok: false, reason: "INVALID_STATE_TRANSITION" });
    expect(canCancelByUser(order(), [payment({ status: "SUCCEEDED", role: "EXCESS" })], holds("ACTIVE"))).toEqual({ ok: false, reason: "PAYMENT_IN_PROGRESS" });
    expect(canCancelByUser(order(), [payment()], holds("CONFIRMING"))).toEqual({ ok: false, reason: "PAYMENT_IN_PROGRESS" });
  });
});

// ───────────────────────────── Tx1 ─────────────────────────────

describe("SM-06 Tx1 confirm entry", () => {
  const RET = { merchantPaymentRef: "nzp_ref_000001", providerPaymentId: "pk_1", amount: TOTAL };

  it("PENDING + READY + ACTIVE holds + matching return → one plan for payment, order and every hold, 3-minute window", () => {
    const p = payment();
    const r = planTx1(order(), p, [p], holds("ACTIVE", 3), RET, NOW);
    expect(r).toEqual({
      ok: true,
      payment: { id: "p1", from: "READY", to: "CONFIRMING", providerPaymentId: "pk_1" },
      order: { id: "o1", from: "PENDING", to: "PAYMENT_CONFIRMING", confirmProtectedUntil: at(CONFIRM_PROTECTION_MS) },
      holds: [
        { id: "h1", from: "ACTIVE", to: "CONFIRMING" },
        { id: "h2", from: "ACTIVE", to: "CONFIRMING" },
        { id: "h3", from: "ACTIVE", to: "CONFIRMING" },
      ],
    });
    if (r.ok) {
      expect(checkPaymentTransition(r.payment.from, r.payment.to, "TX1_CONFIRM_START")).toEqual({ ok: true });
      expect(checkOrderTransition(r.order.from, r.order.to, "TX1_CONFIRM_START")).toEqual({ ok: true });
      for (const h of r.holds) expect(checkHoldTransition(h.from, h.to)).toEqual({ ok: true });
    }
  });

  it.each<[string, () => ReturnType<typeof planTx1>, string, string]>([
    ["payment not READY (stale/replaced attempt)", () => planTx1(order(), payment({ status: "CANCELED" }), [payment({ status: "CANCELED" })], holds("ACTIVE"), RET, NOW), "PAYMENT_NOT_READY", "NO_CHANGE"],
    ["order not PENDING", () => planTx1(order({ status: "EXPIRED" }), payment(), [payment()], holds("EXPIRED"), RET, NOW), "ORDER_NOT_PENDING", "NO_CHANGE"],
    ["return orderId of another attempt", () => planTx1(order(), payment(), [payment()], holds("ACTIVE"), { ...RET, merchantPaymentRef: "nzp_other_0001" }, NOW), "REFERENCE_MISMATCH", "NO_CHANGE"],
    ["return amount tampered (A-055)", () => planTx1(order(), payment(), [payment()], holds("ACTIVE"), { ...RET, amount: BigInt(100) }, NOW), "RETURN_AMOUNT_MISMATCH", "NO_CHANGE"],
    ["requested amount ≠ order total (DB inconsistency)", () => planTx1(order({ totalAmount: BigInt(1) }), payment(), [payment()], holds("ACTIVE"), RET, NOW), "INCONSISTENT_STATE", "NO_CHANGE"],
    ["hold expired exactly now", () => planTx1(order({ holdExpiresAt: NOW }), payment(), [payment()], holds("ACTIVE"), RET, NOW), "HOLD_EXPIRED", "EXPIRE_ORDER"],
    ["a hold is not ACTIVE", () => planTx1(order(), payment(), [payment()], [...holds("ACTIVE", 1), { id: "h9", orderItemId: "i9", sessionSeatId: "s9", status: "EXPIRED" }], RET, NOW), "HOLDS_NOT_ACTIVE", "NO_CHANGE"],
    ["no hold at all", () => planTx1(order(), payment(), [payment()], [], RET, NOW), "HOLDS_NOT_ACTIVE", "NO_CHANGE"],
    ["stored paymentKey differs from the returned one", () => planTx1(order(), payment({ providerPaymentId: "pk_other" }), [payment({ providerPaymentId: "pk_other" })], holds("ACTIVE"), RET, NOW), "REFERENCE_MISMATCH", "NO_CHANGE"],
  ])("%s → %s / %s (confirm is never called)", (_n, run, reason, disposition) => {
    const r = run();
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe(reason);
      expect(r.disposition.kind).toBe(disposition);
    }
  });

  it("1 ms before expiry is still allowed", () => {
    expect(planTx1(order({ holdExpiresAt: at(1) }), payment(), [payment()], holds("ACTIVE"), RET, NOW).ok).toBe(true);
  });
});

// ───────────────────────────── Tx3 ─────────────────────────────

describe("SM-07 Tx3 protection elapsed", () => {
  it("before the window ends → NOT_DUE; at/after → UNKNOWN for payment and order only (holds untouched)", () => {
    const c = confirming();
    expect(planTx3(c.o, c.p, c.all, c.h, at(3 * 60_000 - 1))).toEqual({ ok: false, reason: "NOT_DUE" });
    const r = planTx3(c.o, c.p, c.all, c.h, at(3 * 60_000));
    expect(r).toEqual({ ok: true, payment: { id: "p1", from: "CONFIRMING", to: "UNKNOWN" }, order: { id: "o1", from: "PAYMENT_CONFIRMING", to: "PAYMENT_UNKNOWN" } });
    expect(r).not.toHaveProperty("holds");
  });
  it("idempotent: an UNKNOWN payment is not moved again", () => {
    const c = confirming("PAYMENT_UNKNOWN");
    expect(planTx3(c.o, c.p, c.all, c.h, at(10 * 60_000))).toEqual({ ok: false, reason: "NOT_CONFIRMING" });
  });
});

// ───────────────────────────── failure ─────────────────────────────

describe("SM-08 failure only with evidence", () => {
  it.each(["READY", "AUTH_ONLY", "CANCELED", "PARTIAL_CANCELED", "WAITING_FOR_DEPOSIT"] as const)("REPORTED %s is not failure evidence", (state) => {
    const c = confirming("PAYMENT_UNKNOWN");
    expect(planFailure(c.o, c.p, c.all, c.h, { kind: "PROVIDER_REPORTED", state }, NOW)).toEqual({ ok: false, reason: "NOT_EVIDENCE", detail: state });
  });

  it("admin evidence is refused until Q-005 is decided", () => {
    const c = confirming("PAYMENT_UNKNOWN");
    expect(planFailure(c.o, c.p, c.all, c.h, { kind: "ADMIN_EVIDENCE" }, NOW)).toEqual({ ok: false, reason: "POLICY_UNDECIDED", detail: "Q-005" });
  });

  it("DECLINED with hold time left → FAILED, holds back to ACTIVE, order PENDING, no quota change", () => {
    const c = confirming();
    const r = planFailure(c.o, c.p, c.all, c.h, { kind: "PROVIDER_DECLINED", code: "REJECT_CARD_PAYMENT" }, NOW);
    expect(r).toMatchObject({ ok: true, payment: { to: "FAILED" }, order: { to: "PENDING" }, releaseQuotaSeats: 0 });
    if (r.ok) for (const h of r.holds) expect(h).toMatchObject({ from: "CONFIRMING", to: "ACTIVE" });
  });

  it("REPORTED ABORTED/EXPIRED after the hold time → FAILED, holds EXPIRED, order EXPIRED, quota released", () => {
    const c = confirming("PAYMENT_UNKNOWN");
    for (const state of ["ABORTED", "EXPIRED"] as const) {
      const r = planFailure(c.o, c.p, c.all, c.h, { kind: "PROVIDER_REPORTED", state }, at(10 * 60_000));
      expect(r).toMatchObject({ ok: true, payment: { from: "UNKNOWN", to: "FAILED" }, order: { from: "PAYMENT_UNKNOWN", to: "EXPIRED" }, releaseQuotaSeats: 2 });
      if (r.ok) {
        for (const h of r.holds) expect(checkHoldTransition(h.from, h.to)).toEqual({ ok: true });
        expect(checkOrderTransition(r.order.from, r.order.to, "FAILURE_HOLD_EXPIRED")).toEqual({ ok: true });
        expect(checkPaymentTransition(r.payment.from, r.payment.to, "FAILURE_CONFIRMED")).toEqual({ ok: true });
      }
    }
  });

  it("a READY or already-final payment cannot be failed through this path", () => {
    const c = confirming();
    expect(planFailure(order(), payment(), [payment()], holds("ACTIVE"), { kind: "PROVIDER_DECLINED", code: "X" }, NOW)).toEqual({ ok: false, reason: "NOT_CONFIRM_STARTED" });
    const s = payment({ status: "SUCCEEDED", role: "PRIMARY" });
    expect(planFailure(c.o, s, [s], c.h, { kind: "PROVIDER_DECLINED", code: "X" }, NOW)).toEqual({ ok: false, reason: "NOT_CONFIRM_STARTED" });
  });
});

// ───────────────────────────── approval ─────────────────────────────

describe("SM-09 approval decision (Tx2)", () => {
  it("all checks pass → SELL: PRIMARY, PAID, every hold CONVERTED, every seat SOLD to its item, one ticket per item", () => {
    const c = confirming();
    const d = decideApproval(c.o, c.p, c.all, c.h, seats(), approved(), POLICY) as SalePlan;
    expect(d.kind).toBe("SELL");
    expect(d.payment).toEqual({ id: "p1", from: "CONFIRMING", to: "SUCCEEDED", role: "PRIMARY" });
    expect(d.order).toEqual({ id: "o1", from: "PAYMENT_CONFIRMING", to: "PAID" });
    expect(d.holds.map((h) => h.to)).toEqual(["CONVERTED", "CONVERTED"]);
    expect(d.seats).toEqual([
      { id: "s1", from: "AVAILABLE", to: "SOLD", soldOrderItemId: "i1" },
      { id: "s2", from: "AVAILABLE", to: "SOLD", soldOrderItemId: "i2" },
    ]);
    expect(d.ticketsFor).toEqual([{ orderItemId: "i1", sessionSeatId: "s1" }, { orderItemId: "i2", sessionSeatId: "s2" }]);
    expect(d.approvalColumns).toEqual({
      approved_amount: TOTAL,
      approved_at: NOW,
      pg_transaction_id: "tx_1",
      provider_payment_id: "pk_1",
      method_type: "CARD",
      provider_method_raw: "카드",
      card_company: "SHINHAN",
      easy_pay_provider: null,
    });
    expect(d.approvalColumns).not.toHaveProperty("requested_method_type"); // A-039: never rewritten
    expect(checkPaymentTransition(d.payment.from, d.payment.to, "APPROVAL_CONFIRMED", "PRIMARY")).toEqual({ ok: true });
    expect(checkOrderTransition(d.order.from, d.order.to, "SALE_CONFIRMED")).toEqual({ ok: true });
  });

  it("UNKNOWN resolved by a lookup approval sells the same way", () => {
    const c = confirming("PAYMENT_UNKNOWN");
    expect(decideApproval(c.o, c.p, c.all, c.h, seats(), approved(), POLICY).kind).toBe("SELL");
  });

  it.each<[string, Partial<NormalizedApprovedPayment>, Partial<ApprovalPolicy>, string[], string | null]>([
    ["approved amount differs", { approvedAmount: BigInt(1) }, {}, ["AMOUNT_MISMATCH"], "AMOUNT_MISMATCH"],
    ["currency is not KRW", { currency: "USD" }, {}, ["AMOUNT_MISMATCH"], "AMOUNT_MISMATCH"],
    ["card issuer not approved (D-012)", { cardCompany: "HYUNDAI" }, {}, ["DISALLOWED_METHOD"], "DISALLOWED_METHOD"],
    ["cards disabled", {}, { allowList: { card: false, cardCompanies: ["SHINHAN"], easyPayProviders: [] } }, ["DISALLOWED_METHOD"], "DISALLOWED_METHOD"],
    ["easy-pay provider not allowed", { methodType: "EASY_PAY", methodRaw: "간편결제", easyPayProvider: "KAKAOPAY" }, {}, ["DISALLOWED_METHOD"], "DISALLOWED_METHOD"],
    ["method NAZIR does not sell (raw kept → OTHER)", { methodType: "DISALLOWED", methodRaw: "가상계좌", cardCompany: null }, {}, ["DISALLOWED_METHOD"], "DISALLOWED_METHOD"],
    ["M4: no PG transaction id (unmapped)", { unmapped: [{ field: "pgTransactionId", reason: "missing" }], pgTransactionId: null }, {}, ["EVIDENCE_INCOMPLETE"], "APPROVAL_EVIDENCE_INCOMPLETE"],
    ["M4: no PG transaction id even if the adapter did not flag it", { pgTransactionId: null }, {}, ["EVIDENCE_INCOMPLETE"], "APPROVAL_EVIDENCE_INCOMPLETE"],
    ["H3: provider reported no MID", { merchantId: null, unmapped: [{ field: "merchantId", reason: "missing" }] }, {}, ["EVIDENCE_INCOMPLETE"], "APPROVAL_EVIDENCE_INCOMPLETE"],
    ["H3: card issuer unmapped", { cardCompany: null, unmapped: [{ field: "cardCompany", reason: "unknown_value" }] }, {}, ["DISALLOWED_METHOD", "EVIDENCE_INCOMPLETE"], "DISALLOWED_METHOD"],
    ["M3: card requested, approved as easy pay (allowed provider)", { methodType: "EASY_PAY", methodRaw: "간편결제", cardCompany: null, easyPayProvider: "TOSSPAY" }, {}, ["METHOD_MISMATCH"], "DISALLOWED_METHOD"],
  ])("%s → REVIEW (EXCESS, REVIEW_REQUIRED, holds untouched)", (_n, a, pol, reasons, caseType) => {
    const c = confirming();
    const d = decideApproval(c.o, c.p, c.all, c.h, seats(), approved(a), { ...POLICY, ...pol }) as ReviewPlan;
    expect(d.kind).toBe("REVIEW");
    expect(d.reasons).toEqual(reasons);
    expect(d.caseType).toBe(caseType);
    expect(d.payment).toMatchObject({ to: "SUCCEEDED", role: "EXCESS" });
    expect(d.order).toEqual({ id: "o1", from: "PAYMENT_CONFIRMING", to: "REVIEW_REQUIRED" });
    expect(d).not.toHaveProperty("holds");
    expect(checkOrderTransition(d.order!.from, d.order!.to, "APPROVAL_NEEDS_REVIEW")).toEqual({ ok: true });
  });

  it("DISALLOWED approval is recorded as OTHER + raw label (A-034, A-039)", () => {
    const c = confirming();
    const d = decideApproval(c.o, c.p, c.all, c.h, seats(), approved({ methodType: "DISALLOWED", methodRaw: "가상계좌", cardCompany: null }), POLICY) as ReviewPlan;
    expect(d.approvalColumns).toMatchObject({ method_type: "OTHER", provider_method_raw: "가상계좌", card_company: null });
  });

  it("seats not sellable / holds not CONFIRMING → REVIEW with UNFULFILLABLE_APPROVAL (§11.7 step 3)", () => {
    const c = confirming();
    const sold = decideApproval(c.o, c.p, c.all, c.h, seats(2, { status: "SOLD", soldOrderItemId: "other" }), approved(), POLICY) as ReviewPlan;
    expect(sold).toMatchObject({ kind: "REVIEW", reasons: ["UNFULFILLABLE"], caseType: "UNFULFILLABLE_APPROVAL" });
    const missingSeat = decideApproval(c.o, c.p, c.all, c.h, seats(1), approved(), POLICY) as ReviewPlan;
    expect(missingSeat.reasons).toContain("UNFULFILLABLE");
  });

  it("several problems: UNFULFILLABLE outranks amount, amount outranks method", () => {
    expect(reviewCaseTypeFor(["DISALLOWED_METHOD", "AMOUNT_MISMATCH"])).toBe("AMOUNT_MISMATCH");
    expect(reviewCaseTypeFor(["AMOUNT_MISMATCH", "UNFULFILLABLE"])).toBe("UNFULFILLABLE_APPROVAL");
    expect(reviewCaseTypeFor(["EVIDENCE_INCOMPLETE"])).toBe("APPROVAL_EVIDENCE_INCOMPLETE");
    expect(reviewCaseTypesFor(["METHOD_MISMATCH", "EVIDENCE_INCOMPLETE", "AMOUNT_MISMATCH"])).toEqual(["AMOUNT_MISMATCH", "DISALLOWED_METHOD", "APPROVAL_EVIDENCE_INCOMPLETE"]);
  });

  it("H2 / Unit 3d: no allowlist → REFUSE on every path; mId missing → evidence gap; mId not listed → EXCESS review with MERCHANT_ID_MISMATCH (never SELL); a listed mId sells", () => {
    const c = confirming();
    const f = payment({ status: "FAILED", providerPaymentId: "pk_1" });
    const none = { ...POLICY, expectedMerchantIds: [] };
    expect(decideApproval(c.o, c.p, c.all, c.h, seats(), approved(), none)).toMatchObject({ kind: "REFUSE", reason: "MERCHANT_ID_UNVERIFIED", detail: "unconfigured" });
    expect(decideApproval(order(), f, [f], holds("ACTIVE"), seats(), approved(), none)).toMatchObject({ kind: "REFUSE", reason: "MERCHANT_ID_UNVERIFIED", detail: "unconfigured" });
    expect(decideApproval(c.o, c.p, c.all, c.h, seats(), approved({ approvedAt: null }), none)).toMatchObject({ kind: "REFUSE", reason: "MERCHANT_ID_UNVERIFIED" }); // before anything else is written
    for (const mid of ["someone_else", "NAZIR_MID" /* exact, case-sensitive */]) {
      const d = decideApproval(c.o, c.p, c.all, c.h, seats(), approved({ merchantId: mid }), POLICY) as ReviewPlan;
      expect(d).toMatchObject({ kind: "REVIEW", reasons: ["MERCHANT_ID_MISMATCH"], caseTypes: ["MERCHANT_ID_MISMATCH"], payment: { role: "EXCESS" }, order: { to: "REVIEW_REQUIRED" } });
    }
    expect(decideApproval(c.o, c.p, c.all, c.h, seats(), approved({ merchantId: null, unmapped: [{ field: "merchantId", reason: "missing" }] }), POLICY)).toMatchObject({ kind: "REVIEW", reasons: ["EVIDENCE_INCOMPLETE"], caseTypes: ["APPROVAL_EVIDENCE_INCOMPLETE"] });
    expect(decideApproval(order(), f, [f], holds("ACTIVE"), seats(), approved({ merchantId: "someone_else" }), POLICY)).toMatchObject({
      kind: "REVIEW",
      reasons: ["LATE_APPROVAL_AFTER_FAILURE", "MERCHANT_ID_MISMATCH"],
      caseTypes: ["MERCHANT_ID_MISMATCH", "EXCESS_PAYMENT"],
      order: { to: "REVIEW_REQUIRED" },
    });
    const paid = order({ status: "PAID", confirmedPaymentId: "p0" });
    expect(decideApproval(paid, f, [f], holds("CONVERTED"), seats(), approved({ merchantId: "someone_else" }), POLICY)).toMatchObject({ kind: "REVIEW", reasons: ["ORDER_ALREADY_SETTLED", "MERCHANT_ID_MISMATCH"], order: null });
    const multi = { ...POLICY, expectedMerchantIds: ["other_mid", POLICY.expectedMerchantIds[0]] };
    expect(decideApproval(c.o, c.p, c.all, c.h, seats(), approved(), multi).kind).toBe("SELL");
  });

  it("H3 / M4: evidenceGaps gives fixed codes only (no values)", () => {
    expect(evidenceGaps(approved())).toEqual([]);
    expect(evidenceGaps(approved({ approvedAt: null, pgTransactionId: null, merchantId: null }))).toEqual(["approvedAt:missing", "merchantId:missing", "pgTransactionId:missing"]);
    expect(evidenceGaps(approved({ unmapped: [{ field: "approvedAt", reason: "invalid_format" }, { field: "somethingNew", reason: "missing" }], approvedAt: null }))).toEqual(["approvedAt:invalid_format", "other:missing"]);
    expect(evidenceGaps(approved({ methodType: "DISALLOWED", methodRaw: null }))).toEqual(["method:unrecordable"]);
  });

  it("REVIEW_CASE_SEVERITY: every payment case type is CRITICAL (Unit 3d)", () => {
    expect(REVIEW_CASE_SEVERITY).toEqual({
      PAYMENT_UNKNOWN_PROLONGED: "CRITICAL",
      EXCESS_PAYMENT: "CRITICAL",
      APPROVAL_EVIDENCE_INCOMPLETE: "CRITICAL",
      UNFULFILLABLE_APPROVAL: "CRITICAL",
      AMOUNT_MISMATCH: "CRITICAL",
      DISALLOWED_METHOD: "CRITICAL",
      MERCHANT_ID_MISMATCH: "CRITICAL",
    });
    expect(reviewCaseTypesFor(["METHOD_MISMATCH"])).toEqual(["DISALLOWED_METHOD"]);
    expect(reviewCaseTypesFor(["UNFULFILLABLE", "AMOUNT_MISMATCH", "METHOD_MISMATCH", "MERCHANT_ID_MISMATCH", "EVIDENCE_INCOMPLETE", "ORDER_ALREADY_SETTLED"])).toEqual([
      "UNFULFILLABLE_APPROVAL",
      "AMOUNT_MISMATCH",
      "DISALLOWED_METHOD",
      "MERCHANT_ID_MISMATCH",
      "APPROVAL_EVIDENCE_INCOMPLETE",
      "EXCESS_PAYMENT",
    ]);
  });

  it("an approval for another payment is never recorded on this one", () => {
    const c = confirming();
    expect(decideApproval(c.o, c.p, c.all, c.h, seats(), approved({ merchantPaymentRef: "nzp_other_0001" }), POLICY)).toMatchObject({ kind: "REFUSE", reason: "WRONG_PAYMENT", detail: "merchant_ref" });
    expect(decideApproval(c.o, c.p, c.all, c.h, seats(), approved({ providerPaymentId: "pk_other" }), POLICY)).toMatchObject({ kind: "REFUSE", reason: "WRONG_PAYMENT", detail: "payment_key" });
  });

  it("idempotent re-entry: an already SUCCEEDED payment is not written again (webhook / requery / duplicate return)", () => {
    const s = payment({ status: "SUCCEEDED", role: "PRIMARY", providerPaymentId: "pk_1" });
    const o = order({ status: "PAID", confirmedPaymentId: "p1" });
    expect(decideApproval(o, s, [s], holds("CONVERTED"), seats(2, { status: "SOLD" }), approved(), POLICY)).toMatchObject({ kind: "REFUSE", reason: "ALREADY_APPLIED" });
  });

  it("a READY payment cannot be approved (confirm is only called after Tx1)", () => {
    expect(decideApproval(order(), payment(), [payment()], holds("ACTIVE"), seats(), approved(), POLICY)).toMatchObject({ kind: "REFUSE", reason: "PAYMENT_STATE_NOT_APPROVABLE" });
  });

  it("evidence that cannot be stored is refused, never written partially (A-038, A-039, A-042)", () => {
    const c = confirming();
    expect(decideApproval(c.o, c.p, c.all, c.h, seats(), approved({ methodType: "DISALLOWED", methodRaw: null, unmapped: [{ field: "method", reason: "missing" }] }), POLICY)).toMatchObject({
      kind: "REFUSE",
      reason: "UNRECORDABLE_APPROVAL",
    });
    expect(decideApproval(c.o, c.p, c.all, c.h, seats(), approved({ approvedAt: null, unmapped: [{ field: "approvedAt", reason: "missing" }] }), POLICY)).toMatchObject({
      kind: "REFUSE",
      reason: "UNRECORDABLE_APPROVAL",
    });
  });

  it.each<[string, OrderSnapshot, PaymentSnapshot]>([
    ["late approval of a CANCELED payment, order EXPIRED", order({ status: "EXPIRED" }), payment({ status: "CANCELED", providerPaymentId: "pk_1" })],
    ["second approval for an order already PAID by another payment", order({ status: "PAID", confirmedPaymentId: "p0" }), payment({ status: "CONFIRMING", providerPaymentId: "pk_1" })],
    ["approval for an order already in review", order({ status: "REVIEW_REQUIRED", confirmProtectedUntil: NOW }), payment({ status: "UNKNOWN", providerPaymentId: "pk_1" })],
  ])("%s → EXCESS + EXCESS_PAYMENT, order unchanged", (_n, o, p) => {
    const d = decideApproval(o, p, [p], holds(o.status === "PENDING" ? "ACTIVE" : "CONFIRMING"), seats(), approved(), POLICY) as ReviewPlan;
    expect(d).toMatchObject({ kind: "REVIEW", reasons: ["ORDER_ALREADY_SETTLED"], caseType: "EXCESS_PAYMENT", order: null, payment: { role: "EXCESS", to: "SUCCEEDED" } });
    const event = p.status === "FAILED" || p.status === "CANCELED" ? "LATE_APPROVAL_FOUND" : "APPROVAL_CONFIRMED";
    expect(checkPaymentTransition(d.payment.from, d.payment.to, event, "EXCESS")).toEqual({ ok: true });
  });

  it("four-seat order: every seat, hold and ticket is in the single plan (all-or-nothing is the caller's one transaction)", () => {
    const p = payment({ status: "CONFIRMING", providerPaymentId: "pk_1" });
    const o = order({ status: "PAYMENT_CONFIRMING", confirmProtectedUntil: NOW });
    const d = decideApproval(o, p, [p], holds("CONFIRMING", 4), seats(4), approved(), POLICY) as SalePlan;
    expect(d.kind).toBe("SELL");
    expect([d.holds.length, d.seats.length, d.ticketsFor.length]).toEqual([4, 4, 4]);
    expect(new Set(d.seats.map((s) => s.soldOrderItemId)).size).toBe(4);
  });

  it("one seat of four not sellable → no partial sale: the whole approval goes to review", () => {
    const p = payment({ status: "CONFIRMING", providerPaymentId: "pk_1" });
    const o = order({ status: "PAYMENT_CONFIRMING", confirmProtectedUntil: NOW });
    const s = seats(4);
    s[2] = { ...s[2], status: "BLOCKED" };
    expect(decideApproval(o, p, [p], holds("CONFIRMING", 4), s, approved(), POLICY)).toMatchObject({ kind: "REVIEW", reasons: ["UNFULFILLABLE"] });
  });
});

describe("SM-10 approvalColumnsFor bridges methodRaw → rawMethod (payment-method.ts unchanged)", () => {
  it("maps the provider label into provider_method_raw", () => {
    expect(approvalColumnsFor(approved({ methodType: "EASY_PAY", methodRaw: "간편결제", easyPayProvider: "TOSSPAY", cardCompany: null }))).toMatchObject({
      method_type: "EASY_PAY",
      provider_method_raw: "간편결제",
      easy_pay_provider: "TOSSPAY",
    });
  });
  it("returns null instead of throwing for an unstorable approval", () => {
    expect(approvalColumnsFor(approved({ methodType: "DISALLOWED", methodRaw: null }))).toBeNull();
    expect(approvalColumnsFor(approved({ approvedAt: null }))).toBeNull();
  });
});

// ───────────────────────────── Unit 2.1 — A-055 (M1) ─────────────────────────────

describe("M1 (A-055) browser return amount mismatch → NO_CHANGE", () => {
  const RET = { merchantPaymentRef: "nzp_ref_000001", providerPaymentId: "pk_1", amount: TOTAL };
  const forged = { ...RET, amount: TOTAL - BigInt(1) };

  it("M1-01 mismatch → RETURN_AMOUNT_MISMATCH with NO_CHANGE (no transition planned, so confirm is never reached)", () => {
    const r = planTx1(order(), payment(), [payment()], holds("ACTIVE"), forged, NOW);
    expect(r).toEqual({ ok: false, reason: "RETURN_AMOUNT_MISMATCH", disposition: { kind: "NO_CHANGE" } });
    expect(r).not.toHaveProperty("payment");
  });

  it("M1-02/03/04 the plan leaves payment READY, order PENDING, every hold ACTIVE (inputs unchanged; READY → FAILED no longer exists)", () => {
    const o = order();
    const p = payment();
    const h = holds("ACTIVE", 3);
    const before = JSON.stringify([o, p, h], (_k, v) => (typeof v === "bigint" ? String(v) : v));
    planTx1(o, p, [p], h, forged, NOW);
    expect(JSON.stringify([o, p, h], (_k, v) => (typeof v === "bigint" ? String(v) : v))).toBe(before);
    expect(checkPaymentTransition("READY", "FAILED", "FAILURE_CONFIRMED").ok).toBe(false);
    expect(PAYMENT_EDGES.some((e) => e.from === "READY" && e.to === "FAILED")).toBe(false);
  });

  it("M1-05 after a forged request, the genuine return for the SAME payment passes Tx1", () => {
    const p = payment();
    expect(planTx1(order(), p, [p], holds("ACTIVE"), forged, NOW).ok).toBe(false);
    const genuine = planTx1(order(), p, [p], holds("ACTIVE"), RET, at(1000));
    expect(genuine).toMatchObject({ ok: true, payment: { id: "p1", from: "READY", to: "CONFIRMING" } });
  });

  it("M1-06 a forged request never triggers the expiry path, and expiry / cancel / new-payment decisions are unaffected", () => {
    const expired = order({ holdExpiresAt: NOW });
    expect(planTx1(expired, payment(), [payment()], holds("ACTIVE"), forged, NOW)).toMatchObject({ reason: "RETURN_AMOUNT_MISMATCH", disposition: { kind: "NO_CHANGE" } });
    // the genuine return on the same expired order still goes the documented way
    expect(planTx1(expired, payment(), [payment()], holds("ACTIVE"), RET, NOW)).toMatchObject({ reason: "HOLD_EXPIRED", disposition: { kind: "EXPIRE_ORDER" } });
    // nothing changed → the Step 5-equivalent guards see exactly the same state
    expect(canCancelByUser(order(), [payment()], holds("ACTIVE"))).toEqual({ ok: true, alreadyEnded: false });
    expect(canStartPayment(order(), [payment()], holds("ACTIVE"), NOW)).toEqual({ ok: true, cancelReady: ["p1"] });
  });

  it("M1-07 ordering of concurrent returns: genuine first → forged sees PAYMENT_NOT_READY; forged first → genuine still passes", () => {
    // genuine wins the row lock first: Tx1 commits CONFIRMING; the forged request then reads the committed row
    const confirmingP = payment({ status: "CONFIRMING", providerPaymentId: "pk_1" });
    const confirmingO = order({ status: "PAYMENT_CONFIRMING", confirmProtectedUntil: at(CONFIRM_PROTECTION_MS) });
    expect(planTx1(confirmingO, confirmingP, [confirmingP], holds("CONFIRMING"), forged, NOW)).toMatchObject({ reason: "PAYMENT_NOT_READY", disposition: { kind: "NO_CHANGE" } });
    // forged wins the lock first: it writes nothing, so the genuine request reads the same READY row
    const p = payment();
    planTx1(order(), p, [p], holds("ACTIVE"), forged, NOW);
    expect(planTx1(order(), p, [p], holds("ACTIVE"), RET, NOW).ok).toBe(true);
  });
});

// ───────────────────────────── Unit 2.1 — A-056 (H1) ─────────────────────────────

describe("H1 (A-056) late approval of a FAILED payment on a PENDING order", () => {
  const failed = () => payment({ status: "FAILED", providerPaymentId: "pk_1" });
  const late = (all?: PaymentSnapshot[], h = holds("ACTIVE")) => {
    const f = failed();
    return decideApproval(order(), f, all ?? [f], h, seats(), approved(), POLICY) as ReviewPlan;
  };

  it("H1-01 payment FAILED → SUCCEEDED / EXCESS with the full approval evidence (A-042 single UPDATE)", () => {
    const d = late();
    expect(d.kind).toBe("REVIEW");
    expect(d.payment).toEqual({ id: "p1", from: "FAILED", to: "SUCCEEDED", role: "EXCESS" });
    expect(checkPaymentTransition("FAILED", "SUCCEEDED", "LATE_APPROVAL_FOUND", "EXCESS")).toEqual({ ok: true });
    expect(d.approvalColumns).toEqual({
      approved_amount: TOTAL,
      approved_at: NOW,
      pg_transaction_id: "tx_1",
      provider_payment_id: "pk_1",
      method_type: "CARD",
      provider_method_raw: "카드",
      card_company: "SHINHAN",
      easy_pay_provider: null,
    });
  });

  it("H1-02 order PENDING → REVIEW_REQUIRED (allowed edge), reason LATE_APPROVAL_AFTER_FAILURE, case type EXCESS_PAYMENT", () => {
    const d = late();
    expect(d.order).toEqual({ id: "o1", from: "PENDING", to: "REVIEW_REQUIRED" });
    expect(checkOrderTransition("PENDING", "REVIEW_REQUIRED", "LATE_APPROVAL_REVIEW")).toEqual({ ok: true });
    expect(d.reasons).toEqual(["LATE_APPROVAL_AFTER_FAILURE"]);
    expect(d.caseType).toBe("EXCESS_PAYMENT");
  });

  it("H1-03/04 holds are not in the plan (kept as they are) and no seat or ticket is planned", () => {
    const d = late();
    expect(d).not.toHaveProperty("holds");
    expect(d).not.toHaveProperty("seats");
    expect(d).not.toHaveProperty("ticketsFor");
  });

  const afterH1 = () => ({
    o: order({ status: "REVIEW_REQUIRED" }),
    ps: [payment({ status: "SUCCEEDED", role: "EXCESS", providerPaymentId: "pk_1" })],
    hs: holds("ACTIVE"),
  });

  it("the resulting state is consistent (no dead-end like Unit 2 review finding H1)", () => {
    const { o, ps, hs } = afterH1();
    expect(orderPaymentInconsistencies(o, ps, hs)).toEqual([]);
    expect(seatsProtected(o)).toBe(true);
  });

  it("H1-05 a new payment is refused after H1, even once the hold time is over", () => {
    const { o, ps, hs } = afterH1();
    expect(canStartPayment(o, ps, hs, NOW)).toEqual({ ok: false, reason: "PAYMENT_IN_PROGRESS" });
    expect(canStartPayment({ ...o, holdExpiresAt: at(-60_000) }, ps, hs, NOW)).toEqual({ ok: false, reason: "PAYMENT_IN_PROGRESS" });
  });

  it("H1-06 buyer cancellation is refused (same rule as Step 5 cancelOrder)", () => {
    const { o, ps, hs } = afterH1();
    expect(canCancelByUser(o, ps, hs)).toEqual({ ok: false, reason: "PAYMENT_IN_PROGRESS" });
  });

  it("H1-07/08 holds are never planned for release: no expiry/failure plan applies to a REVIEW_REQUIRED order (DB side: payment-late-approval.test.ts)", () => {
    const { o, ps, hs } = afterH1();
    expect(planTx3(o, ps[0], ps, hs, at(60 * 60_000))).toEqual({ ok: false, reason: "NOT_CONFIRMING" });
    expect(planFailure(o, ps[0], ps, hs, { kind: "PROVIDER_DECLINED", code: "X" }, at(60 * 60_000))).toEqual({ ok: false, reason: "NOT_CONFIRM_STARTED" });
  });

  it("H1-09 the same approval seen again (webhook / requery / duplicate) changes nothing: ALREADY_APPLIED", () => {
    const { o, ps, hs } = afterH1();
    expect(decideApproval(o, ps[0], ps, hs, seats(), approved(), POLICY)).toMatchObject({ kind: "REFUSE", reason: "ALREADY_APPLIED" });
  });

  it("H1-10 late approvals on CANCELED / EXPIRED orders keep the earlier behaviour (EXCESS, order unchanged)", () => {
    for (const [o, p] of [
      [order({ status: "EXPIRED" }), payment({ status: "FAILED", providerPaymentId: "pk_1" })],
      [order({ status: "CANCELED" }), payment({ status: "CANCELED", providerPaymentId: "pk_1" })],
      [order({ status: "EXPIRED" }), payment({ status: "CANCELED", providerPaymentId: "pk_1" })],
    ] as const) {
      const d = decideApproval(o, p, [p], holds("EXPIRED"), seats(), approved(), POLICY) as ReviewPlan;
      expect(d).toMatchObject({ kind: "REVIEW", reasons: ["ORDER_ALREADY_SETTLED"], caseType: "EXCESS_PAYMENT", order: null, cancelReady: [] });
    }
  });

  it("a READY attempt the buyer opened after the failure is canceled in the same plan; others untouched", () => {
    const f = failed();
    const r = payment({ id: "p2", merchantPaymentRef: "nzp_ref_000002" });
    const d = decideApproval(order(), f, [f, r], holds("ACTIVE"), seats(), approved(), POLICY) as ReviewPlan;
    expect(d.cancelReady).toEqual(["p2"]);
    expect(d.order).toEqual({ id: "o1", from: "PENDING", to: "REVIEW_REQUIRED" });
  });

  it("CANCELED attempt of a PENDING order (separate decision 2026-11-28): same handling as A-056 — EXCESS, REVIEW_REQUIRED, holds untouched, READY canceled", () => {
    const c = payment({ status: "CANCELED", providerPaymentId: null });
    const r = payment({ id: "p2", merchantPaymentRef: "nzp_ref_000002" });
    const d = decideApproval(order(), c, [c, r], holds("ACTIVE"), seats(), approved(), POLICY) as ReviewPlan;
    expect(d).toMatchObject({
      kind: "REVIEW",
      reasons: ["LATE_APPROVAL_AFTER_CANCEL"],
      caseType: "EXCESS_PAYMENT",
      payment: { from: "CANCELED", to: "SUCCEEDED", role: "EXCESS" },
      order: { from: "PENDING", to: "REVIEW_REQUIRED" },
      cancelReady: ["p2"],
    });
    expect(checkPaymentTransition("CANCELED", "SUCCEEDED", "LATE_APPROVAL_FOUND", "EXCESS")).toEqual({ ok: true });
    expect(checkOrderTransition("PENDING", "REVIEW_REQUIRED", "LATE_APPROVAL_REVIEW")).toEqual({ ok: true });
    expect(d).not.toHaveProperty("holds");
    // independent of MID / amount problems, exactly like A-056 (no sale is possible on this path)
    expect(decideApproval(order(), c, [c], holds("ACTIVE"), seats(), approved({ approvedAmount: BigInt(1), merchantId: "someone_else" }), POLICY)).toMatchObject({ kind: "REVIEW", reasons: ["LATE_APPROVAL_AFTER_CANCEL", "MERCHANT_ID_MISMATCH"] });
  });

  it("H1 is applied even if the approval itself would also need review for other reasons (amount / MID) — order still REVIEW_REQUIRED", () => {
    const f = failed();
    const d = decideApproval(order(), f, [f], holds("ACTIVE"), seats(), approved({ approvedAmount: BigInt(1), merchantId: "someone_else" }), POLICY) as ReviewPlan;
    expect(d).toMatchObject({ kind: "REVIEW", order: { to: "REVIEW_REQUIRED" }, payment: { role: "EXCESS" } });
  });

  it("an inconsistent PENDING state is refused instead of being moved to review", () => {
    const f = failed();
    expect(decideApproval(order(), f, [f], holds("CONFIRMING"), seats(), approved(), POLICY)).toMatchObject({ kind: "REFUSE", reason: "INCONSISTENT_STATE" });
  });
});
