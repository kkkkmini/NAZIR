/**
 * Ending a PENDING order: expiry (DATABASE.md §11.4 `expireOrder`) and user cancellation (§11.5), A-020 / A-029.
 *
 * ONE booking transaction per order, global lock order (§13.2):
 *   0. read the order's (subject, show session) without a lock — both are immutable for an order
 *   1. purchase_quotas (subject, session)  FOR UPDATE
 *   2. orders                              FOR UPDATE, then re-check the state with statements run AFTER the locks
 *   3. payments of the order               FOR UPDATE
 *   6. seat_holds of the order             UPDATE (ACTIVE → EXPIRED / RELEASED)
 * Session seats (step 5) are not touched: an ended hold simply stops being live; the seat row stays AVAILABLE.
 *
 * Protection (D-003, A-001 — never released here):
 *   - an order that is not PENDING (PAYMENT_CONFIRMING / PAYMENT_UNKNOWN / REVIEW_REQUIRED / PAID / …) — the payment
 *     state machine (Step 6) and the admin procedures own it;
 *   - a PENDING order that nevertheless has a payment in CONFIRMING / UNKNOWN / SUCCEEDED or a CONFIRMING hold (an
 *     inconsistent state): left untouched and reported, never forced.
 *   A READY payment (checkout opened, server confirm never called → no money moved, A-001) is set to CANCELED in the
 *   same transaction, as §11.4 / §11.5 / §12.2 define. No provider call happens here.
 *
 * Effects on success: holds ended, order EXPIRED / CANCELED with closed_at, counted_seats -= number of holds that were
 * ACTIVE (exactly once: a second run finds the order no longer PENDING), order status log, payment status log for a
 * canceled READY payment, outbox event ORDER_EXPIRED / ORDER_CANCELED (next aggregate version). All or nothing.
 */
import type { SqlExecutor } from "../db/sql";
import { AppError } from "../lib/errors";
import {readAmountReview} from "./manual-receipt-amount-review";
import { lockSeatsSorted } from "./locks";
import { lockBookingSession } from "./session-lock";
import { runBookingTx, type BookingTxDeps } from "./tx";

export type OrderEndSource = "API" | "EXPIRY_JOB" | "SYSTEM";

export type ExpireOutcome =
  | { kind: "expired"; orderId: string; seats: number }
  | { kind: "not_found"; orderId: string }
  | { kind: "not_pending"; orderId: string; status: string }
  | { kind: "not_due"; orderId: string }
  | { kind: "needs_review"; orderId: string; reason: "payment_in_progress" | "confirming_hold" };

export interface OrderSummary {
  orderId: string;
  orderNumber: string;
  status: string;
}

interface OrderRef {
  identity_subject_id: string;
  show_session_id: string;
}
interface LockedOrder {
  status: string;
  order_number: string;
  due: boolean;
  payment_mode: string;
  deposit_reported_at: Date | null;
}

/** Steps 0–2: lock quota then order; returns the order re-read under the locks (null if it does not exist). */
async function lockOrder(tx: SqlExecutor, orderId: string): Promise<(LockedOrder & OrderRef) | null> {
  const [ref] = await tx<OrderRef>(`SELECT "identity_subject_id", "show_session_id" FROM "orders" WHERE "id" = $1::uuid`, [orderId]);
  if (!ref) return null;
  await tx(
    `SELECT 1 AS "locked" FROM "purchase_quotas" WHERE "identity_subject_id" = $1::uuid AND "show_session_id" = $2::uuid FOR UPDATE`,
    [ref.identity_subject_id, ref.show_session_id],
  );
  const [o] = await tx<LockedOrder>(
    `SELECT "status", "order_number", ("hold_expires_at" <= clock_timestamp()) AS "due", "payment_mode", "deposit_reported_at" FROM "orders" WHERE "id" = $1::uuid FOR UPDATE`,
    [orderId],
  );
  return o ? { ...o, ...ref } : null;
}

/** Steps 3 + inconsistency guard. Returns the READY payment ids to cancel, or a reason the order must not be ended. */
async function lockPayments(tx: SqlExecutor, orderId: string): Promise<{ ready: string[] } | { blocked: "payment_in_progress" | "confirming_hold" }> {
  const pays = await tx<{ id: string; status: string }>(`SELECT "id", "status" FROM "payments" WHERE "order_id" = $1::uuid ORDER BY "id" FOR UPDATE`, [orderId]);
  if (pays.some((p) => p.status === "CONFIRMING" || p.status === "UNKNOWN" || p.status === "SUCCEEDED")) return { blocked: "payment_in_progress" };
  const [c] = await tx<{ n: number }>(`SELECT count(*)::int AS "n" FROM "seat_holds" WHERE "order_id" = $1::uuid AND "status" = 'CONFIRMING'`, [orderId]);
  if (Number(c.n) > 0) return { blocked: "confirming_hold" };
  return { ready: pays.filter((p) => p.status === "READY").map((p) => p.id) };
}

/** Steps 3–6 writes for a PENDING order whose payments were checked. */
async function endPending(
  tx: SqlExecutor,
  orderId: string,
  o: LockedOrder & OrderRef,
  readyPayments: string[],
  to: "EXPIRED" | "CANCELED",
  source: OrderEndSource,
): Promise<number> {
  for (const pid of readyPayments) {
    await tx(`UPDATE "payments" SET "status" = 'CANCELED', "canceled_at" = now(), "updated_at" = now() WHERE "id" = $1::uuid AND "status" = 'READY'`, [pid]);
    await tx(`INSERT INTO "payment_status_logs" ("payment_id", "from_status", "to_status", "source", "note") VALUES ($1::uuid, 'READY', 'CANCELED', $2, $3)`, [
      pid,
      source === "API" ? "API" : "SYSTEM",
      to === "EXPIRED" ? "order expired" : "order canceled",
    ]);
  }
  const holds =
    to === "EXPIRED"
      ? await tx<{ id: string }>(
          `UPDATE "seat_holds" SET "status" = 'EXPIRED', "ended_at" = now(), "updated_at" = now() WHERE "order_id" = $1::uuid AND "status" = 'ACTIVE' RETURNING "id"`,
          [orderId],
        )
      : await tx<{ id: string }>(
          `UPDATE "seat_holds" SET "status" = 'RELEASED', "released_reason" = 'USER_CANCELED', "ended_at" = now(), "updated_at" = now()
            WHERE "order_id" = $1::uuid AND "status" = 'ACTIVE' RETURNING "id"`,
          [orderId],
        );
  const n = holds.length;
  if (n > 0) {
    await tx(
      `UPDATE "purchase_quotas" SET "counted_seats" = "counted_seats" - $3::int, "version" = "version" + 1, "updated_at" = now()
        WHERE "identity_subject_id" = $1::uuid AND "show_session_id" = $2::uuid`,
      [o.identity_subject_id, o.show_session_id, n],
    );
  }
  await tx(`UPDATE "orders" SET "status" = $2, "closed_at" = now(), "updated_at" = now() WHERE "id" = $1::uuid AND "status" = 'PENDING'`, [orderId, to]);
  await tx(`INSERT INTO "order_status_logs" ("order_id", "from_status", "to_status", "source") VALUES ($1::uuid, 'PENDING', $2, $3)`, [orderId, to, source]);
  await tx(
    `INSERT INTO "outbox_events" ("event_type", "aggregate_type", "aggregate_id", "aggregate_version", "payload", "status")
     SELECT $2, 'ORDER', $1::uuid, COALESCE(max("aggregate_version"), 0) + 1, $3::jsonb, 'PENDING'
       FROM "outbox_events" WHERE "aggregate_type" = 'ORDER' AND "aggregate_id" = $1::uuid`,
    [orderId, to === "EXPIRED" ? "ORDER_EXPIRED" : "ORDER_CANCELED", JSON.stringify({ orderNumber: o.order_number, status: to, releasedSeats: n })],
  );
  return n;
}

/** The expireOrder body, for callers that already run inside a booking transaction they own entirely. */
async function expireInTx(tx: SqlExecutor, orderId: string, source: OrderEndSource, manualOnly=false): Promise<ExpireOutcome> {
  const o = await lockOrder(tx, orderId);
  if (!o || (manualOnly && o.payment_mode!=="MANUAL_TRANSFER")) return { kind: "not_found", orderId };
  if (o.status !== "PENDING") return { kind: "not_pending", orderId, status: o.status };
  if (!o.due || o.deposit_reported_at != null) return { kind: "not_due", orderId };
  const p = await lockPayments(tx, orderId);
  if ("blocked" in p) return { kind: "needs_review", orderId, reason: p.blocked };
  const seats = await endPending(tx, orderId, o, p.ready, "EXPIRED", source);
  return { kind: "expired", orderId, seats };
}

/**
 * expireOrder(orderId): idempotent, safe to run concurrently (callers serialise on the quota and order locks; the
 * second one sees the order no longer PENDING). Never expires a PENDING order before its hold_expires_at (DB time).
 */
export async function expireOrder(deps: BookingTxDeps, orderId: string, source: OrderEndSource = "EXPIRY_JOB", manualOnly=false): Promise<ExpireOutcome> {
  const outcome = await runBookingTx(deps, { name: "order.expire", fn: (tx) => expireInTx(tx, orderId, source, manualOnly) });
  if (outcome.kind === "needs_review") console.error(`[order-expire] order left untouched: ${outcome.reason} order=${orderId}`);
  return outcome;
}

/**
 * cancelOrder (§11.5, API §4.5). ONE transaction: the BOOKING session row of this browser (as order creation), then
 * quota → order → payments → holds. The session's subject must own the order.
 *   PENDING, hold not expired  → CANCELED (holds RELEASED / USER_CANCELED, READY payment CANCELED)
 *   PENDING, hold expired      → EXPIRED (the order already ran out: it is ended as an expiry, not a cancellation)
 *   CANCELED / EXPIRED         → idempotent success with the current state (nothing written)
 *   PAYMENT_CONFIRMING / PAYMENT_UNKNOWN / REVIEW_REQUIRED, or an inconsistent PENDING → 409 PAYMENT_IN_PROGRESS
 *   PAID / UNFULFILLED / REFUNDED → 409 INVALID_STATE_TRANSITION (refunds are an admin procedure, Step 8)
 *   not this subject's order   → 404 NOT_FOUND (existence is not revealed); LOOKUP session → 403
 */
export async function cancelOrder(deps: BookingTxDeps, orderId: string, session: { tokenHash: string; bindingHash: string }): Promise<OrderSummary> {
  return runBookingTx(deps, {
    name: "order.cancel",
    fn: async (tx) => {
      const s = await lockBookingSession(tx, session.tokenHash, session.bindingHash);
      if (s.purpose !== "BOOKING") throw new AppError("SESSION_PURPOSE_MISMATCH", "예매용 본인인증이 필요합니다.");
      const o = await lockOrder(tx, orderId);
      if (!o || o.identity_subject_id !== s.identity_subject_id) throw new AppError("NOT_FOUND", "주문을 찾을 수 없습니다.");
      const summary = (status: string): OrderSummary => ({ orderId, orderNumber: o.order_number, status });
      if (o.status === "CANCELED" || o.status === "EXPIRED") return summary(o.status);
      if (o.status === "PAYMENT_CONFIRMING" || o.status === "PAYMENT_UNKNOWN" || o.status === "REVIEW_REQUIRED")
        throw new AppError("PAYMENT_IN_PROGRESS", "결제 확인 중인 주문은 취소할 수 없습니다.");
      if (o.status !== "PENDING") throw new AppError("INVALID_STATE_TRANSITION", "이 주문은 취소할 수 없습니다. 환불은 고객센터로 문의해 주세요.");
      // Cancellation after bank instructions is still a policy decision; fail closed until a transfer-specific flow exists.
      if(o.payment_mode==="MANUAL_TRANSFER")throw new AppError("PAYMENT_IN_PROGRESS","계좌이체 주문 취소는 관리자에게 문의해 주세요.");
      const p = await lockPayments(tx, orderId);
      if ("blocked" in p) {
        console.error(`[order-cancel] order left untouched: ${p.blocked} order=${orderId}`);
        throw new AppError("PAYMENT_IN_PROGRESS", "결제 확인 중인 주문은 취소할 수 없습니다.");
      }
      const to = o.due ? "EXPIRED" : "CANCELED";
      await endPending(tx, orderId, o, p.ready, to, "API");
      return summary(to);
    },
  });
}

/** Explicit operator fallback in isolated manual-transfer rehearsal. Same expiry guards as the scheduled job.
 * Caller must authenticate and authorize the operator in the SAME transaction. Never releases a timely report. */
export async function expireManualTransferInTx(tx:SqlExecutor,orderId:string,adminId:string):Promise<ExpireOutcome>{
 const result=await expireInTx(tx,orderId,"SYSTEM",true);
 if(result.kind==="expired")await tx(`INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,after_data) VALUES($1::uuid,'MANUAL_TRANSFER_EXPIRED','ORDER',$2::uuid,jsonb_build_object('releasedSeats',$3::int)) RETURNING id`,[adminId,orderId,result.seats]);
 return result;
}

/** Isolated operator rehearsal only, not customer self-cancellation policy.
 * The authenticated operator has verified the customer's request AND checked the bank.
 * A report, observed receipt, or payment prevents this no-funds path. */
export async function cancelUnpaidManualTestInTx(tx:SqlExecutor,orderId:string,adminId:string,intakeId:string){
 const o=await lockOrder(tx,orderId);
 if(!o||o.payment_mode!=="MANUAL_TRANSFER")throw new AppError("NOT_FOUND","계좌이체 주문을 찾을 수 없습니다.");
 const [intake]=await tx<{id:string}>(`SELECT id FROM admin_audit_logs WHERE id=$1::uuid AND target_type='ORDER' AND target_id=$2::uuid AND action='MANUAL_TRANSFER_REQUEST_RECEIVED' AND after_data->>'kind'='CANCELLATION'`,[intakeId,orderId]);
 if(!intake)throw new AppError("INVALID_STATE_TRANSITION","해당 주문의 고객 취소 요청 기록이 필요합니다.");
 if(o.status==="CANCELED"||o.status==="EXPIRED")return {status:o.status,releasedSeats:0,changed:false};
 if(o.status!=="PENDING"||o.deposit_reported_at!==null)throw new AppError("INVALID_STATE_TRANSITION","입금 신고 또는 결제된 주문은 미입금 취소로 처리할 수 없습니다.");
 const p=await lockPayments(tx,orderId);
 const amountReview=await readAmountReview(tx,orderId);
 if(amountReview&&(BigInt(amountReview.amountWon)!==BigInt(amountReview.returnedWon)||BigInt(amountReview.returnPendingWon)>BigInt(0)))throw new AppError("INVALID_STATE_TRANSITION","기록된 입금액을 확인해 주세요.");
 if("blocked" in p||p.ready.length||(await tx(`SELECT id FROM payments WHERE order_id=$1::uuid`,[orderId])).length||(await tx(`SELECT id FROM admin_audit_logs WHERE target_type='ORDER' AND target_id=$1::uuid AND action IN ('BANK_RECEIPT_REVIEW_REQUIRED','BANK_RECEIPT_APPROVED')`,[orderId])).length)
 throw new AppError("INVALID_STATE_TRANSITION","입금 또는 결제 기록이 있어 별도 확인이 필요합니다.");
 const to=o.due?"EXPIRED":"CANCELED";
 const releasedSeats=await endPending(tx,orderId,o,[],to,"SYSTEM");
 await tx(`INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,after_data) VALUES($1::uuid,'MANUAL_TRANSFER_UNPAID_CANCELED','ORDER',$2::uuid,jsonb_build_object('intakeId',$3::text,'bankChecked',true,'status',$4::text,'releasedSeats',$5::int)) RETURNING id`,[adminId,orderId,intakeId,to,releasedSeats]);
 return {status:to,releasedSeats,changed:true};
}

/** Explicit isolated operator resolution after the full protection window and a bank recheck.
 * A timely report is immutable and never released by a timer. This path cannot run on a payment
 * or a known receipt; that needs a separate financial decision. Caller authorizes in the same tx. */
export async function rejectUnfundedReportInTx(tx:SqlExecutor,orderId:string,adminId:string,exceptionAccountAlias?:string){
 const o=await lockOrder(tx,orderId);
 if(!o||o.payment_mode!=="MANUAL_TRANSFER")throw new AppError("NOT_FOUND","계좌이체 주문을 찾을 수 없습니다.");
 const conflict=()=>new AppError("INVALID_STATE_TRANSITION","신고 주문의 은행 내역 및 좌석 상태를 다시 확인해 주세요.");
 const action=exceptionAccountAlias?"MANUAL_TRANSFER_EXCEPTION_CLOSED":"MANUAL_TRANSFER_REPORT_REJECTED";
 const [prior]=await tx<{id:string}>(`SELECT id FROM admin_audit_logs WHERE target_type='ORDER' AND target_id=$1::uuid AND action=$2`,[orderId,action]);
 if(prior&&o.status==="CANCELED")return {status:"CANCELED",releasedSeats:0,changed:false};
 if(o.status!=="PENDING"||!o.deposit_reported_at||!o.due)throw conflict();
 if((await tx(`SELECT id FROM payments WHERE order_id=$1::uuid ORDER BY id FOR UPDATE`,[orderId])).length)throw conflict();
 const evidence=await tx<{receipt_id:string|null;reason:string|null;action:string}>(`SELECT after_data->>'receiptId' AS receipt_id,after_data->>'reason' AS reason,action FROM admin_audit_logs WHERE target_type='ORDER' AND target_id=$1::uuid AND action IN ('BANK_RECEIPT_REVIEW_REQUIRED','BANK_RECEIPT_APPROVED')`,[orderId]);
 const amountReview=await readAmountReview(tx,orderId);
 const net=amountReview?BigInt(amountReview.amountWon)-BigInt(amountReview.returnedWon):BigInt(0);
 if(amountReview&&BigInt(amountReview.returnPendingWon)>BigInt(0))throw conflict();
 if(!exceptionAccountAlias&&(evidence.length||net>BigInt(0)))throw conflict();
 if(exceptionAccountAlias&&(!amountReview||evidence.length)){
   // Only known, attributable mismatches; ambiguous or allocated evidence needs human investigation.
   if(!evidence.length||evidence.some(e=>e.action!=="BANK_RECEIPT_REVIEW_REQUIRED"||!e.receipt_id||!["UNDERPAID","OVERPAID","LATE","REVIEW_ONLY"].includes(e.reason??"")))throw conflict();
   const ids=[...new Set(evidence.map(e=>e.receipt_id!))].sort();
   for(const id of ids){
    const [r]=await tx<{id:string;account_alias:string}>(`SELECT id,account_alias FROM bank_receipts WHERE id::text=$1 FOR UPDATE`,[id]);
    if(!r||r.account_alias!==exceptionAccountAlias)throw conflict();
    if((await tx(`SELECT id FROM payments WHERE bank_receipt_id=$1::uuid`,[r.id])).length||
    (await tx(`SELECT id FROM admin_audit_logs WHERE target_type='ORDER' AND target_id<>$1::uuid AND action='BANK_RECEIPT_REVIEW_REQUIRED' AND after_data->>'receiptId'=$2`,[orderId,r.id])).length)throw conflict();
   }
 }
 const items=await tx<{id:string;session_seat_id:string}>(`SELECT id,session_seat_id FROM order_items WHERE order_id=$1::uuid ORDER BY session_seat_id`,[orderId]);
 if(items.length<1||items.length>10)throw conflict();
 const seats=await lockSeatsSorted(tx,items.map(i=>i.session_seat_id));
 if(seats.length!==items.length||seats.some(s=>s.status!=="AVAILABLE"||s.soldOrderItemId!==null||s.showSessionId!==o.show_session_id))throw conflict();
 const holds=await tx<{id:string;status:string;order_item_id:string;session_seat_id:string}>(`SELECT id,status,order_item_id,session_seat_id FROM seat_holds WHERE order_id=$1::uuid ORDER BY id FOR UPDATE`,[orderId]);
 if(holds.length!==items.length||items.some(i=>!holds.some(h=>h.status==="CONFIRMING"&&h.order_item_id===i.id&&h.session_seat_id===i.session_seat_id)))throw conflict();
 if((await tx(`SELECT t.id FROM tickets t JOIN order_items i ON i.id=t.order_item_id WHERE i.order_id=$1::uuid`,[orderId])).length)throw conflict();
 const n=items.length;
 const q=await tx(`UPDATE purchase_quotas SET counted_seats=counted_seats-$3::int,version=version+1,updated_at=clock_timestamp() WHERE identity_subject_id=$1::uuid AND show_session_id=$2::uuid AND counted_seats >= $3::int RETURNING counted_seats`,[o.identity_subject_id,o.show_session_id,n]);
 if(q.length!==1)throw conflict();
 const ended=await tx(`UPDATE seat_holds SET status='RELEASED',released_reason='ADMIN_RESOLVED',ended_at=clock_timestamp(),updated_at=clock_timestamp() WHERE order_id=$1::uuid AND status='CONFIRMING' RETURNING id`,[orderId]);
 if(ended.length!==n)throw conflict();
 const changed=await tx(`UPDATE orders SET status='CANCELED',closed_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1::uuid AND status='PENDING' RETURNING id`,[orderId]);
 if(changed.length!==1)throw conflict();
 await tx(`INSERT INTO order_status_logs(order_id,from_status,to_status,source,admin_id) VALUES($1::uuid,'PENDING','CANCELED','ADMIN',$2::uuid) RETURNING id`,[orderId,adminId]);
 await tx(`INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,after_data) VALUES($1::uuid,$4,'ORDER',$2::uuid,jsonb_build_object('bankChecked',true,'releasedSeats',$3::int)) RETURNING id`,[adminId,orderId,n,action]);
 await tx(`INSERT INTO outbox_events(event_type,aggregate_type,aggregate_id,aggregate_version,payload,status) SELECT 'ORDER_CANCELED','ORDER',$1::uuid,coalesce(max(aggregate_version),0)+1,$2::jsonb,'PENDING' FROM outbox_events WHERE aggregate_type='ORDER' AND aggregate_id=$1::uuid`,[orderId,JSON.stringify({orderNumber:o.order_number,status:"CANCELED",releasedSeats:n})]);
 return {status:"CANCELED",releasedSeats:n,changed:true};
}
