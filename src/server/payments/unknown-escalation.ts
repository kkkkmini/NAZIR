/** Q-003: persistent 30-minute operator review, plus alert eligibility diagnostics.
 * Durable deduplicated notification intents; external delivery requires a separate approved channel.
 * No change to order, payment, quota or hold state.
 */
import {runBookingTx,type BookingTxDeps} from "../booking/tx";
import {lockOrderForPayment,lockOrderPayments} from "./tx-common";
import {openPaymentReviewCase} from "./records";
import {queueUnknownAlerts} from "../jobs/monitoring";
export interface UnknownEscalationSummary { alertDue:number; imminent:number; reviewCreated:number; reviewErrors:number; alertsCreated:number }
export async function inspectUnknownEscalations(deps:BookingTxDeps,batchSize:number):Promise<UnknownEscalationSummary>{
  if(!Number.isInteger(batchSize)||batchSize<1||batchSize>100)throw new Error("INVALID_ESCALATION_BATCH");
  const counts=await runBookingTx(deps,{name:"payment.recovery.alert-diagnostics",fn:async tx=>{
    const [r]=await tx<{alert_due:number;imminent:number}>(`SELECT
      count(*) FILTER (WHERE p.unknown_since<=statement_timestamp()-interval '10 minutes' OR ss.starts_at<=statement_timestamp()+interval '24 hours')::int AS alert_due,
      count(*) FILTER (WHERE ss.starts_at<=statement_timestamp()+interval '24 hours')::int AS imminent
      FROM payments p JOIN orders o ON o.id=p.order_id JOIN show_sessions ss ON ss.id=o.show_session_id
      WHERE p.status='UNKNOWN'`,[]);
    return {alertDue:Number(r.alert_due),imminent:Number(r.imminent)};
  }});
  const candidates=await runBookingTx(deps,{name:"payment.recovery.review-scan",fn:tx=>tx<{id:string;order_id:string}>(`SELECT p.id,p.order_id FROM payments p
    WHERE p.status='UNKNOWN' AND p.unknown_since<=statement_timestamp()-interval '30 minutes'
      AND NOT EXISTS(SELECT 1 FROM review_cases r WHERE r.case_type='PAYMENT_UNKNOWN_PROLONGED' AND r.dedupe_key='payment:'||p.id::text AND r.status<>'RESOLVED')
    ORDER BY p.unknown_since,p.id LIMIT $1::int`,[batchSize])});
  const alertsCreated=await runBookingTx(deps,{name:"payment.recovery.alert-intents",fn:tx=>queueUnknownAlerts(tx,batchSize)});
  const result={...counts,reviewCreated:0,reviewErrors:0,alertsCreated};
  for(const c of candidates){
    try{
      const created=await runBookingTx(deps,{name:"payment.recovery.review-open",fn:async tx=>{
        const order=await lockOrderForPayment(tx,c.order_id);if(!order)return false;
        const payments=await lockOrderPayments(tx,c.order_id);
        if(!payments.some(p=>p.id===c.id&&p.status==="UNKNOWN"))return false;
        const [row]=await tx<{due:boolean}>(`SELECT unknown_since<=clock_timestamp()-interval '30 minutes' AS due FROM payments WHERE id=$1::uuid AND status='UNKNOWN'`,[c.id]);
        if(row?.due!==true)return false;
        const review=await openPaymentReviewCase(tx,{type:"PAYMENT_UNKNOWN_PROLONGED",orderId:c.order_id,paymentId:c.id,detail:{reason:"UNKNOWN_30_MINUTES"}});
        return review.created;
      }});
      if(created)result.reviewCreated++;
    }catch{result.reviewErrors++;}
  }
  return result;
}
