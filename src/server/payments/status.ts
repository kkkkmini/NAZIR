/**
 * GET /api/v1/orders/{orderId}/payments/{paymentId} — payment status (Step 6 1차-B, API_SPEC §4.8). Read only.
 *
 * Access ("주문 접근", §4.0): this browser's ACTIVE BOOKING or LOOKUP session (token hash + binding hash both match,
 * not expired) whose subject is the order's subject. Order access sessions (`__Host-nz_oa_*`) are Step 7 and are not
 * accepted here yet. Every miss (no order, other subject, payment of another order) is 404 — existence is not revealed.
 * The session row is NOT updated (a status poll is not a booking write). No provider is called: a PG requery from
 * this endpoint is a later recovery unit (rate-limited per payment), and the response never carries PG raw data.
 */
import { runBookingTx, type BookingTxDeps } from "../booking/tx";
import { AppError } from "../lib/errors";
import { UUID } from "./tx-common";

export interface PaymentStatusInput {
  orderId: string;
  paymentId: string;
  sessionTokenHash: string;
  bindingHash: string;
}

export interface PaymentStatusBody {
  paymentId: string;
  status: string;
  orderStatus: string;
  message: string;
}

/** Buyer-facing message per order status (never a PG message). */
export function paymentStatusMessage(orderStatus: string, paymentStatus: string): string {
  switch (orderStatus) {
    case "PAID":
      return "결제가 완료되었습니다.";
    case "PAYMENT_CONFIRMING":
    case "PAYMENT_UNKNOWN":
      return "결제 결과를 확인하고 있습니다. 좌석은 보호되고 있습니다. 다시 결제하지 마세요.";
    case "REVIEW_REQUIRED":
    case "UNFULFILLED":
      return "결제 확인이 필요한 주문입니다. 담당자가 확인 후 안내드립니다. 다시 결제하지 마세요.";
    case "PENDING":
      return paymentStatus === "FAILED" ? "결제가 승인되지 않았습니다. 좌석 점유 시간 안에 다시 결제할 수 있습니다." : "결제가 완료되지 않았습니다. 좌석 점유 시간 안에 다시 결제할 수 있습니다.";
    case "EXPIRED":
      return "좌석 점유 시간이 지나 주문이 만료되었습니다.";
    case "CANCELED":
      return "취소된 주문입니다.";
    case "REFUNDED":
      return "환불된 주문입니다.";
    default:
      return "주문 상태를 확인하고 있습니다.";
  }
}

const notFound = () => new AppError("NOT_FOUND", "결제를 찾을 수 없습니다.");

export async function getPaymentStatus(deps: { tx: BookingTxDeps }, input: PaymentStatusInput): Promise<PaymentStatusBody> {
  if (!UUID.test(input.orderId) || !UUID.test(input.paymentId)) throw notFound();
  return runBookingTx(deps.tx, {
    name: "payment.status",
    fn: async (tx) => {
      const sessions = await tx<{ identity_subject_id: string }>(
        `SELECT "identity_subject_id" FROM "identity_sessions"
          WHERE "token_hash" = $1 AND "browser_binding_hash" = $2 AND "status" = 'ACTIVE' AND "expires_at" > now() AND "purpose" IN ('BOOKING', 'LOOKUP')`,
        [input.sessionTokenHash, input.bindingHash],
      );
      if (sessions.length !== 1) {
        const copied = await tx<{ n: number }>(`SELECT count(*)::int AS "n" FROM "identity_sessions" WHERE "token_hash" = $1 AND "status" = 'ACTIVE' AND "expires_at" > now()`, [
          input.sessionTokenHash,
        ]);
        if (Number(copied[0]?.n) > 0) throw new AppError("BROWSER_BINDING_MISMATCH", "인증을 시작한 브라우저에서만 진행할 수 있습니다.");
        throw new AppError("IDENTITY_SESSION_REQUIRED", "본인인증이 필요합니다.");
      }
      const rows = await tx<{ payment_status: string; order_status: string; identity_subject_id: string }>(
        `SELECT p."status" AS "payment_status", o."status" AS "order_status", o."identity_subject_id"
           FROM "payments" p JOIN "orders" o ON o."id" = p."order_id"
          WHERE p."id" = $1::uuid AND p."order_id" = $2::uuid`,
        [input.paymentId, input.orderId],
      );
      const r = rows[0];
      if (!r || r.identity_subject_id !== sessions[0].identity_subject_id) throw notFound();
      return { paymentId: input.paymentId, status: r.payment_status, orderStatus: r.order_status, message: paymentStatusMessage(r.order_status, r.payment_status) };
    },
  });
}
