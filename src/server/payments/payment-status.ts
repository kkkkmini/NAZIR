/**
 * GET /api/v1/orders/{orderId}/payments/{paymentId} — payment status for the result page's polling (API_SPEC §4.8,
 * Step 6 unit 5). Returns the DB state only: payment status and order status are distinct fields; no provider key,
 * merchant reference, approval body, failure code text, amount evidence or personal data.
 *
 * Authorization (subset of API §4.0 "주문 접근", fail closed): binding cookie + identity session cookie of THIS browser,
 * ACTIVE and unexpired, purpose BOOKING or LOOKUP, same identity subject as the order; the payment must belong to the
 * order. The order access session (order cookie) is NOT accepted here yet: the shared order-access module lives on the
 * unmerged Step 7 branch (docs/STEP7_HANDOFF.md) — swap it in at `authorize()` when the branches are integrated.
 * Read-only for the session (no last_used_at touch). Not this subject's order / payment: 404 (existence not revealed).
 *
 * Tx3 hook: if the order is PAYMENT_CONFIRMING and its 3-minute protection is over, the existing Tx3
 * (markConfirmUnknown) is run before answering, so the page says "확인 중" truthfully as PAYMENT_UNKNOWN. Tx3 only
 * moves CONFIRMING → UNKNOWN (holds stay protected) and is idempotent; no provider call is made here (re-query is
 * the Unit 6 recovery worker).
 */
import { BINDING_COOKIE, IDENTITY_SESSION_COOKIE, isValidBindingValue, isValidToken, readCookie } from "../lib/cookies";
import { sha256Hex } from "../lib/crypto/hmac";
import { AppError, retryAfterHeader, toErrorResponse } from "../lib/errors";
import { runBookingTx, type BookingTxDeps } from "../booking/tx";
import type { SqlExecutor } from "../db/sql";
import { markConfirmUnknown } from "./tx3";
import { UUID } from "./tx-common";

export interface PaymentStatusDeps {
  tx: () => BookingTxDeps;
}

export interface PaymentStatusBody {
  paymentId: string;
  orderId: string;
  status: string;
  orderStatus: string;
  holdExpiresAt: string;
  serverNow: string;
  message: string;
}

/** Fixed audience texts by ORDER status (the payment status alone does not decide what the buyer sees). */
const MESSAGE: Record<string, string> = {
  PAID: "결제가 완료되고 예매가 확정되었습니다.",
  PAYMENT_CONFIRMING: "결제 결과를 확인하고 있습니다. 좌석은 보호되고 있습니다. 다시 결제하지 마세요.",
  PAYMENT_UNKNOWN: "결제 결과를 확인하고 있습니다. 좌석은 보호되고 있습니다. 다시 결제하지 마세요.",
  REVIEW_REQUIRED: "결제 내용을 운영자가 확인하고 있습니다. 좌석은 보호되고 있습니다. 다시 결제하지 마세요.",
  PENDING: "결제가 완료되지 않았습니다. 좌석 확보 시간 안에 다시 결제할 수 있습니다.",
  EXPIRED: "좌석 확보 시간이 끝났습니다. 좌석을 다시 선택해 주세요.",
  CANCELED: "주문이 취소되었습니다.",
  UNFULFILLED: "예매를 확정하지 못했습니다. 안내에 따라 환불이 진행됩니다.",
  REFUNDED: "환불이 완료된 주문입니다.",
};

interface Row {
  payment_id: string;
  order_id: string;
  payment_status: string;
  order_status: string;
  hold_expires_at: Date;
  now: Date;
  tx3_due: boolean;
}

async function authorizeAndRead(tx: SqlExecutor, input: { tokenHash: string; bindingHash: string; orderId: string; paymentId: string }): Promise<Row> {
  const [s] = await tx<{ identity_subject_id: string; binding_ok: boolean }>(
    `SELECT "identity_subject_id", ("browser_binding_hash" = $2) AS "binding_ok" FROM "identity_sessions"
      WHERE "token_hash" = $1 AND "status" = 'ACTIVE' AND "expires_at" > now() AND "purpose" IN ('BOOKING', 'LOOKUP')`,
    [input.tokenHash, input.bindingHash],
  );
  if (!s) throw new AppError("IDENTITY_SESSION_REQUIRED", "본인인증이 필요합니다.");
  if (!s.binding_ok) throw new AppError("BROWSER_BINDING_MISMATCH", "인증을 시작한 브라우저에서만 진행할 수 있습니다.");
  const [r] = await tx<Row>(
    `SELECT p."id" AS "payment_id", o."id" AS "order_id", p."status" AS "payment_status", o."status" AS "order_status", o."hold_expires_at",
            clock_timestamp() AS "now",
            (o."status" = 'PAYMENT_CONFIRMING' AND p."status" = 'CONFIRMING' AND o."confirm_protected_until" <= clock_timestamp()) AS "tx3_due"
       FROM "payments" p JOIN "orders" o ON o."id" = p."order_id"
      WHERE p."id" = $1::uuid AND o."id" = $2::uuid AND o."identity_subject_id" = $3::uuid`,
    [input.paymentId, input.orderId, s.identity_subject_id],
  );
  if (!r) throw new AppError("NOT_FOUND", "결제 정보를 찾을 수 없습니다.");
  return r;
}

export async function readPaymentStatus(deps: BookingTxDeps, input: { tokenHash: string; bindingHash: string; orderId: string; paymentId: string }): Promise<PaymentStatusBody> {
  const read = () => runBookingTx(deps, { name: "payment.status.read", fn: (tx) => authorizeAndRead(tx, input) });
  let r = await read();
  if (r.tx3_due) {
    await markConfirmUnknown(deps, r.order_id);
    r = await read();
  }
  return {
    paymentId: r.payment_id,
    orderId: r.order_id,
    status: r.payment_status,
    orderStatus: r.order_status,
    holdExpiresAt: r.hold_expires_at.toISOString(),
    serverNow: r.now.toISOString(),
    message: MESSAGE[r.order_status] ?? "주문 상태를 확인해 주세요.",
  };
}

export async function handlePaymentStatus(request: Request, params: { orderId: string; paymentId: string }, deps: PaymentStatusDeps): Promise<Response> {
  const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
  try {
    const cookies = request.headers.get("cookie");
    const binding = readCookie(cookies, BINDING_COOKIE);
    if (!isValidBindingValue(binding ?? undefined)) throw new AppError("BROWSER_BINDING_REQUIRED", "브라우저 확인이 필요합니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.");
    const token = readCookie(cookies, IDENTITY_SESSION_COOKIE);
    if (!isValidToken(token)) throw new AppError("IDENTITY_SESSION_REQUIRED", "본인인증이 필요합니다.");
    if (!UUID.test(params.orderId.toLowerCase()) || !UUID.test(params.paymentId.toLowerCase())) throw new AppError("VALIDATION_FAILED", "요청 형식이 올바르지 않습니다.");
    const body = await readPaymentStatus(deps.tx(), {
      tokenHash: sha256Hex(token),
      bindingHash: sha256Hex(binding!),
      orderId: params.orderId.toLowerCase(),
      paymentId: params.paymentId.toLowerCase(),
    });
    return Response.json(body, { status: 200, headers });
  } catch (e) {
    if (!(e instanceof AppError)) console.error("[payment-status] failed:", e instanceof Error ? e.name : typeof e);
    const { status, body } = toErrorResponse(e);
    return Response.json(body, { status, headers: { ...headers, ...retryAfterHeader(e) } });
  }
}
