/**
 * 환불 화면 규칙(Phase 1, E-005 / D-007) — 순수 함수.
 *
 * 서버가 최종 판단한다(createRefundRequest / recordSeatRefundIntake / approveRefund / recordPgExecution).
 * 이 모듈은 운영자가 명백히 불가능한 요청을 보내지 않도록 미리 안내하는 용도다.
 * - 좌석 환불: 주 결제(PRIMARY·SUCCEEDED), 결제 완료(PAID) 주문, 발권(ISSUED) 좌석, 좌석 가격 전액(수수료 없음), 최대 10좌석.
 * - 초과 결제 반환: EXCESS·SUCCEEDED 결제, 승인액 − (완료 + 진행 중 환불) 이하.
 * - 차등 수수료·당일 환불 제한 등 향후 정책은 적용하지 않는다(서버도 미구현).
 */
import type { AuditRow, OrderDetail, OrderItem, PaymentRow, RefundRow } from "../api/types";
import type { Capability } from "./permissions";

export const MAX_SEAT_ITEMS = 10;
const IN_FLIGHT: readonly string[] = ["REQUESTED", "VERIFYING"];

/** 결제별 환불 가능 잔액 = 승인액 − (완료 + 요청·검증 중 환불). 서버 checkRefundBudget과 같은 계산. */
export function refundableBalance(payment: PaymentRow, refunds: readonly RefundRow[]): bigint | null {
  if (payment.status !== "SUCCEEDED" || payment.approvedAmount === null || !/^\d+$/.test(payment.approvedAmount)) return null;
  let used = BigInt(0);
  for (const r of refunds) {
    if (r.paymentId !== payment.id) continue;
    if (r.status === "COMPLETED" || IN_FLIGHT.includes(r.status)) used += BigInt(r.totalAmount);
  }
  const left = BigInt(payment.approvedAmount) - used;
  return left > BigInt(0) ? left : BigInt(0);
}

export function primaryPayments(order: OrderDetail): PaymentRow[] {
  return order.payments.filter((p) => p.role === "PRIMARY" && p.status === "SUCCEEDED");
}

export function excessPayments(order: OrderDetail): PaymentRow[] {
  return order.payments.filter((p) => p.role === "EXCESS" && p.status === "SUCCEEDED");
}

export type ItemEligibility = { ok: true } | { ok: false; reason: string };

/** 좌석별 1차 안내. 이미 다른 환불에 포함된 좌석인지는 읽기 API가 알려주지 않으므로 서버가 최종 판단한다. */
export function seatItemEligibility(order: OrderDetail, item: OrderItem): ItemEligibility {
  if (order.status !== "PAID") return { ok: false, reason: "결제 완료 주문이 아님" };
  if (item.ticketStatus !== "ISSUED") return { ok: false, reason: item.ticketStatus === "USED" ? "사용된 티켓" : item.ticketStatus === "VOID" ? "무효 티켓" : "발권 전" };
  if (!/^\d+$/.test(item.price)) return { ok: false, reason: "가격 정보 오류" };
  return { ok: true };
}

export interface SeatRefundDraft {
  paymentId: string;
  itemIds: readonly string[];
  reason: string;
}

/** 좌석 환불 요청 본문. 금액은 좌석 가격 그대로(운영자가 입력하지 않음). */
export function buildSeatRefund(order: OrderDetail, draft: SeatRefundDraft) {
  const items = draft.itemIds.map((id) => {
    const item = order.items.find((i) => i.id === id);
    if (!item) throw new Error("ITEM_NOT_IN_ORDER");
    if (!/^\d+$/.test(item.price)) throw new Error("PRICE_INVALID");
    const amount = Number(item.price);
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error("PRICE_INVALID");
    return { orderItemId: item.id, amount };
  });
  if (items.length < 1 || items.length > MAX_SEAT_ITEMS) throw new Error("ITEM_COUNT_INVALID");
  return { paymentId: draft.paymentId, refundType: "SEAT" as const, items, reason: draft.reason.trim() };
}

export function seatRefundTotal(order: OrderDetail, itemIds: readonly string[]): string {
  let t = BigInt(0);
  for (const id of itemIds) {
    const item = order.items.find((i) => i.id === id);
    if (item && /^\d+$/.test(item.price)) t += BigInt(item.price);
  }
  return t.toString();
}

/** 초과 결제 반환 금액 검증. 오류 문구 또는 null. */
export function excessAmountError(raw: string, balance: bigint | null): string | null {
  if (!/^\d+$/.test(raw.trim())) return "금액을 원 단위 정수로 입력해 주세요.";
  const v = BigInt(raw.trim());
  if (v <= BigInt(0)) return "0원보다 커야 합니다.";
  if (BigInt(Number(v)) !== v) return "금액이 너무 큽니다.";
  if (balance !== null && v > balance) return "환불 가능 잔액을 초과합니다.";
  return null;
}

/* ───────── 진행 단계 ───────── */

export type StepState = "done" | "current" | "todo" | "unknown" | "skipped";
export interface RefundStep {
  key: "REQUEST" | "INTAKE" | "APPROVE" | "PG_EXECUTED" | "VERIFY";
  label: string;
  state: StepState;
}

/**
 * 감사 로그(SUPER_ADMIN만 조회 가능)로 접수·승인 기록을 확인한다. 감사 로그를 읽지 못하면 null을 넘기며,
 * 그때 REQUESTED 상태의 접수·승인 단계는 "확인 불가(unknown)"로 표시한다 — 추정하지 않는다.
 */
export function refundSteps(refund: RefundRow, audit: readonly AuditRow[] | null): RefundStep[] {
  const has = (action: string) => (audit ? audit.some((a) => a.action === action && a.targetId === refund.id) : null);
  const seat = refund.refundType === "SEAT";
  const intake = seat ? has("SEAT_REFUND_INTAKE") : true;
  const approved = has("REFUND_APPROVE");
  const s = refund.status;
  const past = s === "VERIFYING" || s === "COMPLETED" || s === "FAILED";

  const known = (v: boolean | null): StepState => (v === null ? "unknown" : v ? "done" : "todo");
  const steps: RefundStep[] = [{ key: "REQUEST", label: "요청 기록", state: "done" }];
  if (seat) steps.push({ key: "INTAKE", label: "접수·미사용 확인", state: past ? "done" : s === "WITHDRAWN" ? (intake ? "done" : "skipped") : known(intake) });
  steps.push({ key: "APPROVE", label: "최고 관리자 승인", state: past ? "done" : s === "WITHDRAWN" ? (approved ? "done" : "skipped") : known(approved) });
  steps.push({ key: "PG_EXECUTED", label: "PG 취소 실행 기록", state: past ? "done" : s === "WITHDRAWN" ? "skipped" : "todo" });
  steps.push({ key: "VERIFY", label: "PG 결과 검증", state: s === "COMPLETED" ? "done" : s === "VERIFYING" ? "current" : s === "FAILED" ? "done" : s === "WITHDRAWN" ? "skipped" : "todo" });

  // REQUESTED: 첫 미완료(또는 확인 불가) 단계를 현재 단계로 표시
  if (s === "REQUESTED") {
    const first = steps.find((x) => x.state === "todo");
    if (first && !steps.some((x) => x.state === "unknown")) first.state = "current";
  }
  return steps;
}

export type RefundAction = "INTAKE" | "APPROVE" | "PG_EXECUTED" | "VERIFY" | "WITHDRAW";

const ACTION_CAP: Record<RefundAction, Capability> = {
  INTAKE: "REFUND_REQUEST",
  APPROVE: "REFUND_APPROVE",
  PG_EXECUTED: "REFUND_RECORD",
  VERIFY: "REFUND_VERIFY",
  WITHDRAW: "REFUND_WITHDRAW",
};

/**
 * 현재 상태에서 서버가 받아들일 수 있는 작업 목록(권한 포함).
 * 감사 로그로 단계가 확인되면 순서를 지켜 다음 작업만 보여주고, 확인할 수 없으면(STAFF) 상태상 가능한 작업을 모두 보여준다.
 */
export function refundActions(refund: RefundRow, steps: readonly RefundStep[], allowed: (c: Capability) => boolean): RefundAction[] {
  const out: RefundAction[] = [];
  const st = (k: RefundStep["key"]) => steps.find((x) => x.key === k)?.state;
  if (refund.status === "REQUESTED") {
    const seat = refund.refundType === "SEAT";
    const intake = seat ? st("INTAKE") : "done";
    const approve = st("APPROVE");
    if (seat && intake !== "done") out.push("INTAKE");
    if (approve !== "done" && intake !== "todo" && intake !== "current") out.push("APPROVE");
    if (approve !== "todo" && approve !== "current" && intake !== "todo" && intake !== "current") out.push("PG_EXECUTED");
    out.push("WITHDRAW");
  } else if (refund.status === "VERIFYING") {
    out.push("VERIFY");
  }
  return out.filter((a) => allowed(ACTION_CAP[a]));
}

export function isTerminalRefund(status: string): boolean {
  return status === "COMPLETED" || status === "FAILED" || status === "WITHDRAWN";
}
