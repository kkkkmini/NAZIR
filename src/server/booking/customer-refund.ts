import type { SqlExecutor } from "../db/sql";
import { AppError } from "../lib/errors";
import { encryptPii } from "../lib/crypto/pii";
import { signVersioned, verifyVersioned } from "../lib/crypto/hmac";
import type { Keyring } from "../lib/secrets";
import { createRefundRequest } from "../admin/refund-request";
import { SALES_CUTOFF_SQL } from "../catalog/sales-cutoff";
import { lockOrderForPayment, lockOrderPayments } from "../payments/tx-common";
import { lockSeatsSorted } from "./locks";
import { calculateActiveRefund, REFUND_POLICY_VERSION } from "./refund-policy";

export const invalidRefund = () => new AppError("VALIDATION_FAILED", "환불 신청 정보를 확인해 주세요.");
const unavailable = () => new AppError("INVALID_STATE_TRANSITION", "지금은 선택한 좌석을 취소할 수 없습니다. 예매 상태를 다시 확인해 주세요.");
const missing = () => new AppError("NOT_FOUND", "예매를 찾을 수 없습니다.");
const QUOTE_TTL_MS = 5 * 60_000;

export type RefundDestination = { bank: string; accountNumber: string; accountHolder: string; reason: string };
type RefundLine = { id: string; label: string; price: number; seatId: string };
type RefundOrder = { paymentId: string | null; eligible: boolean };

async function findOrder(tx: SqlExecutor, orderId: string, subjectId: string) {
  const [row] = await tx<RefundOrder>(`
    SELECT o.confirmed_payment_id AS "paymentId",
           (o.status='PAID' AND o.refund_policy_version=$3 AND ss.starts_at>clock_timestamp()) AS eligible
    FROM orders o JOIN show_sessions ss ON ss.id=o.show_session_id
    WHERE o.id=$1::uuid AND o.identity_subject_id=$2::uuid AND o.payment_mode='MANUAL_TRANSFER'
  `, [orderId, subjectId, REFUND_POLICY_VERSION]);
  if (!row) throw missing();
  return row;
}

async function eligibleLines(tx: SqlExecutor, orderId: string): Promise<RefundLine[]> {
  return tx<RefundLine>(`
    SELECT i.id, s.seat_label AS label, i.price::int AS price, ss.id AS "seatId"
    FROM order_items i JOIN tickets t ON t.order_item_id=i.id
    JOIN session_seats ss ON ss.id=i.session_seat_id JOIN seats s ON s.id=ss.seat_id
    WHERE i.order_id=$1::uuid AND t.status='ISSUED' AND ss.status='SOLD' AND ss.sold_order_item_id=i.id
    AND NOT EXISTS (
      SELECT 1 FROM refund_items ri JOIN refunds r ON r.id=ri.refund_id
      WHERE ri.order_item_id=i.id AND r.status IN ('REQUESTED','VERIFYING','COMPLETED')
    ) ORDER BY i.id
  `, [orderId]);
}

export async function readCustomerRefunds(tx: SqlExecutor, orderId: string, subjectId: string) {
  const order = await findOrder(tx, orderId, subjectId);
  const refunds = await tx<{ id: string; status: string; amount: number; seatLabels: string[] }>(`
    SELECT r.id, r.status, r.total_amount::int AS amount,
      ARRAY(SELECT s.seat_label FROM refund_items ri JOIN order_items i ON i.id=ri.order_item_id
        JOIN session_seats ss ON ss.id=i.session_seat_id JOIN seats s ON s.id=ss.seat_id
        WHERE ri.refund_id=r.id ORDER BY s.seat_label) AS "seatLabels"
    FROM refunds r WHERE r.order_id=$1::uuid AND r.customer_seats_released_at IS NOT NULL
    ORDER BY r.created_at DESC, r.id
  `, [orderId]);
  const seats = order.eligible && order.paymentId ? await eligibleLines(tx, orderId) : [];
  return { seats: seats.map(({ id, label, price }) => ({ id, label, price })), refunds };
}

async function selectedLines(tx: SqlExecutor, orderId: string, subjectId: string, ids: string[]) {
  const order = await findOrder(tx, orderId, subjectId);
  if (!order.eligible || !order.paymentId) throw unavailable();
  const lines = (await eligibleLines(tx, orderId)).filter(line => ids.includes(line.id));
  if (lines.length !== ids.length) throw unavailable();
  return { lines, paymentId: order.paymentId, amounts: calculateActiveRefund(lines) };
}

// The active full-price policy and original line prices uniquely determine all amounts.
// Before adding a graduated version, bind the explicit per-line net and fee, not just the policy ID.
function quoteMessage(orderId: string, subjectId: string, paymentId: string, lines: RefundLine[], expiry: number) {
  return JSON.stringify([orderId, subjectId, paymentId, lines.map(i => [i.id, i.price]), REFUND_POLICY_VERSION, expiry]);
}

export async function quoteCustomerRefund(tx: SqlExecutor, orderId: string, subjectId: string, ids: string[], keys: Keyring) {
  const { lines, paymentId, amounts } = await selectedLines(tx, orderId, subjectId, ids);
  const [{ now }] = await tx<{ now: Date }>("SELECT clock_timestamp() AS now", []);
  const expires = now.getTime() + QUOTE_TTL_MS;
  const proof = signVersioned(keys, "customer-refund-quote", quoteMessage(orderId, subjectId, paymentId, lines, expires));
  return { total: amounts.total, fee: amounts.fee, feeRate: amounts.feeRate, expiresAt: new Date(expires).toISOString(), quoteToken: `${expires}:${proof}` };
}

/** Caller authenticates and holds the idempotency record in this transaction. */
export async function requestCustomerRefund(tx: SqlExecutor, orderId: string, subjectId: string, ids: string[],
  quoteToken: string, destination: RefundDestination, quoteKeys: Keyring, piiKeys: Keyring) {
  return releaseImmediateRefund(tx,orderId,ids,{kind:"customer",subjectId,quoteToken,destination,quoteKeys,piiKeys});
}

/** Caller authorizes the admin and reserves idempotency within this isolated transaction. */
export async function cancelAdminBooking(tx:SqlExecutor,orderId:string,ids:string[],adminId:string,reason:string,payout?:{destination:Omit<RefundDestination,"reason">;piiKeys:Keyring}){
 return releaseImmediateRefund(tx,orderId,ids,{kind:"admin",adminId,reason,payout});
}
type ReleaseActor={kind:"customer";subjectId:string;quoteToken:string;destination:RefundDestination;quoteKeys:Keyring;piiKeys:Keyring}|{kind:"admin";adminId:string;reason:string;payout?:{destination:Omit<RefundDestination,"reason">;piiKeys:Keyring}};
async function releaseImmediateRefund(tx:SqlExecutor,orderId:string,ids:string[],actor:ReleaseActor){
  if(actor.kind==="customer")await findOrder(tx,orderId,actor.subjectId);
  const order=await lockOrderForPayment(tx,orderId);
  if(!order||(actor.kind==="customer"&&order.identitySubjectId!==actor.subjectId))throw missing();
  const subjectId=order.identitySubjectId;
  await lockOrderPayments(tx, orderId);
  const { lines, paymentId, amounts } = await selectedLines(tx, orderId, subjectId, ids);
  const seats = await lockSeatsSorted(tx, lines.map(line => line.seatId));
  if (seats.length !== lines.length || lines.some(line => !seats.some(seat =>
    seat.id === line.seatId && seat.showSessionId === order.showSessionId &&
    seat.status === "SOLD" && seat.soldOrderItemId === line.id))) throw unavailable();
  const holds = await tx<{ status: string }>(`
    SELECT status FROM seat_holds WHERE order_id=$1::uuid AND order_item_id=ANY($2::uuid[]) ORDER BY id FOR UPDATE
  `, [orderId, ids]);
  const tickets = await tx<{ id: string; status: string }>(`
    SELECT id,status FROM tickets WHERE order_item_id=ANY($1::uuid[]) ORDER BY id FOR UPDATE
  `, [ids]);
  if (holds.length !== lines.length || holds.some(hold => hold.status !== "CONVERTED") ||
    tickets.length !== lines.length || tickets.some(ticket => ticket.status !== "ISSUED")) throw unavailable();

  await tx("SELECT id FROM show_sessions WHERE id=$1::uuid FOR SHARE", [order.showSessionId]);
  const [decision] = await tx<{ now: Date; beforeStart: boolean; sellable: boolean }>(`
    WITH decision AS MATERIALIZED (SELECT clock_timestamp() AS now)
    SELECT d.now, (ss.starts_at>d.now) AS "beforeStart",
      (ss.sales_status='ON_SALE' AND d.now<ss.starts_at-${SALES_CUTOFF_SQL} AND sh.status='PUBLISHED'
        AND (sh.sales_opens_at IS NULL OR sh.sales_opens_at<=d.now)
        AND (sh.sales_closes_at IS NULL OR sh.sales_closes_at>d.now)) AS sellable
    FROM show_sessions ss JOIN shows sh ON sh.id=ss.show_id CROSS JOIN decision d WHERE ss.id=$1::uuid
  `, [order.showSessionId]);
  if(!decision.beforeStart)throw unavailable();
  if(actor.kind==="customer"){
   const [expiry,proof]=actor.quoteToken.split(":");const expires=Number(expiry);
   if(!Number.isSafeInteger(expires)||decision.now.getTime()>=expires||!verifyVersioned(actor.quoteKeys,"customer-refund-quote",quoteMessage(orderId,subjectId,paymentId,lines,expires),proof))throw new AppError("INVALID_STATE_TRANSITION","환불 금액을 다시 확인해 주세요.",{reason:"REFUND_QUOTE_EXPIRED_OR_CHANGED"});
  }
  const refund=await createRefundRequest(tx,orderId,{paymentId,refundType:"SEAT",reason:actor.kind==="customer"?"고객 취소 신청":actor.reason,items:amounts.items.map(line=>({orderItemId:line.id,amount:line.amount}))},actor.kind==="admin"?actor.adminId:null,actor.kind==="admin"?"MANUAL_TRANSFER_TEST":"CUSTOMER_TRANSFER");
  const payout=actor.kind==="customer"?actor:actor.payout;
  const encrypted=payout?encryptPii(payout.piiKeys,"refunds.destination",JSON.stringify({refundId:refund.id,...payout.destination})):null;
  const status = decision.sellable ? "AVAILABLE" : "BLOCKED";
  for (const line of lines) {
    const changed = await tx(`UPDATE session_seats SET status=$2,sold_order_item_id=NULL,updated_at=$4::timestamptz
      WHERE id=$1::uuid AND status='SOLD' AND sold_order_item_id=$3::uuid RETURNING id`,
    [line.seatId, status, line.id, decision.now]);
    if (changed.length !== 1) throw unavailable();
    await tx(`INSERT INTO seat_status_logs(session_seat_id,from_status,to_status,order_item_id,actor_type,admin_id)
      VALUES ($1::uuid,'SOLD',$2,$3::uuid,$4,$5::uuid) RETURNING id`, [line.seatId,status,line.id,actor.kind==="admin"?"ADMIN":"SYSTEM",actor.kind==="admin"?actor.adminId:null]);
  }
  const voided = await tx(`UPDATE tickets SET status='VOID',voided_at=$2::timestamptz,updated_at=$2::timestamptz
    WHERE id=ANY($1::uuid[]) AND status='ISSUED' RETURNING id`, [tickets.map(ticket => ticket.id), decision.now]);
  const quota = await tx(`UPDATE purchase_quotas SET counted_seats=counted_seats-$3::int,version=version+1,updated_at=$4::timestamptz
    WHERE identity_subject_id=$1::uuid AND show_session_id=$2::uuid AND counted_seats >= $3::int RETURNING counted_seats`,
  [subjectId, order.showSessionId, lines.length, decision.now]);
  if (voided.length !== lines.length || quota.length !== 1) throw unavailable();
  const saved = await tx(`UPDATE refunds SET customer_seats_released_at=$2::timestamptz,refund_destination_encrypted=$3
    WHERE id=$1::uuid RETURNING id`, [refund.id, decision.now, encrypted]);
  if (saved.length !== 1) throw unavailable();
  return { id: refund.id, status: refund.status, amount: amounts.total, fee: amounts.fee, original: amounts.original, seatLabels: lines.map(line => line.label) };
}
