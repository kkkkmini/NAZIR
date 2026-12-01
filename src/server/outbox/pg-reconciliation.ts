import type { PaymentProviderName } from "../payments/providers/types";
import type { SqlExecutor } from "../db/sql";

/** Proposed independent daily report contract. Existing PaymentProvider lookup is not a
 * complete transaction list; it cannot discover an approval absent from the DB.
 * No live report provider, pagination protocol or credential is assumed here. */
export interface PgReportEntry {
  provider:PaymentProviderName;
  providerPaymentId:string;
  merchantPaymentRef:string;
  approvedAmount:bigint;
  canceledAmount:bigint;
  currency:string;
}
export interface LedgerPayment {
  id:string;
  provider:PaymentProviderName;
  providerPaymentId:string|null;
  merchantPaymentRef:string;
  status:string;
  requestedAmount:bigint;
  approvedAmount:bigint|null;
  refundedAmount:bigint;
  pendingRefundAmount:bigint;
  currency:string;
}
export type PgIssueCode="UNMATCHED_APPROVAL"|"IDENTITY_MISMATCH"|"UNRECORDED_APPROVAL"|"AMOUNT_MISMATCH"|"REFUND_UNRECORDED"|"REFUND_PENDING_VERIFICATION"|"REFUND_MISMATCH"|"DUPLICATE_REPORT_ENTRY"|"INVALID_REPORT_ENTRY";
export interface PgIssue {code:PgIssueCode;paymentId?:string;}
const key=(provider:string,id:string)=>provider+":"+id;
function valid(e:PgReportEntry):boolean {
  return (e.provider==="MOCK"||e.provider==="TOSS")&&typeof e.providerPaymentId==="string"&&/^[!-~]{1,200}$/.test(e.providerPaymentId)&&
    typeof e.merchantPaymentRef==="string"&&/^[A-Za-z0-9_=-]{6,64}$/.test(e.merchantPaymentRef)&&
    typeof e.approvedAmount==="bigint"&&typeof e.canceledAmount==="bigint"&&e.approvedAmount>BigInt(0)&&e.canceledAmount>=BigInt(0)&&e.canceledAmount<=e.approvedAmount&&/^[A-Z]{3}$/.test(e.currency);
}
/** Pure, one-direction reconciliation of provider reports against a stable DB ledger.
 * Missing rows in an incomplete/day-scoped report are NOT proof of payment failure.
 * Report IDs, raw provider fields, names, and secrets never leave this function. */
export function reconcilePgReport(report:readonly PgReportEntry[],ledger:readonly LedgerPayment[]):PgIssue[]{
  const byRef=new Map<string,LedgerPayment>();const byKey=new Map<string,LedgerPayment>();
  for(const p of ledger){
    const ref=key(p.provider,p.merchantPaymentRef);
    if(byRef.has(ref))throw new Error("DUPLICATE_LEDGER_REFERENCE");
    byRef.set(ref,p);
    if(p.providerPaymentId){
      const k=key(p.provider,p.providerPaymentId);
      if(byKey.has(k))throw new Error("DUPLICATE_LEDGER_KEY");
      byKey.set(k,p);
    }
  }
  const issues:PgIssue[]=[];const counts=new Map<string,number>();const refs=new Map<string,number>();
  for(const e of report)if(valid(e)){const k=key(e.provider,e.providerPaymentId),r=key(e.provider,e.merchantPaymentRef);counts.set(k,(counts.get(k)??0)+1);refs.set(r,(refs.get(r)??0)+1);}
  const seen=new Set<string>();
  for(const e of report){
    if(!valid(e)){issues.push({code:"INVALID_REPORT_ENTRY"});continue;}
    const k=key(e.provider,e.providerPaymentId);
    const refKey=key(e.provider,e.merchantPaymentRef);
    if((counts.get(k)??0)>1||(refs.get(refKey)??0)>1){const conflict=(counts.get(k)??0)>1?"key:"+k:"ref:"+refKey;if(!seen.has(conflict))issues.push({code:"DUPLICATE_REPORT_ENTRY"});seen.add(conflict);continue;}
    const ref=byRef.get(key(e.provider,e.merchantPaymentRef));const match=byKey.get(k);
    if(!ref&&!match){issues.push({code:"UNMATCHED_APPROVAL"});continue;}
    if(!ref||!match||ref.id!==match.id){issues.push({code:"IDENTITY_MISMATCH",paymentId:(match??ref)?.id});continue;}
    const p=match;
    const add=(code:PgIssueCode)=>issues.push({code,paymentId:p.id});
    if(p.status!=="SUCCEEDED"){add("UNRECORDED_APPROVAL");continue;}
    if(p.currency!==e.currency||p.approvedAmount!==e.approvedAmount)add("AMOUNT_MISMATCH");
    if(e.canceledAmount>p.refundedAmount){
      if(e.canceledAmount-p.refundedAmount<=p.pendingRefundAmount)add("REFUND_PENDING_VERIFICATION");
      else add("REFUND_UNRECORDED");
    }else if(e.canceledAmount<p.refundedAmount)add("REFUND_MISMATCH");
  }
  return issues;
}
type DbPayment={id:string;provider:PaymentProviderName;provider_payment_id:string|null;merchant_payment_ref:string;status:string;requested_amount:string;approved_amount:string|null;refunded_amount:string;pending_refund_amount:string;currency:string};
/** Parameterized exact-key/ref lookup. No payment or refund state transitions here. */
export async function readReportLedger(sql:SqlExecutor,provider:PaymentProviderName,report:readonly PgReportEntry[],maxEntries:number):Promise<LedgerPayment[]>{
  if(!Number.isInteger(maxEntries)||maxEntries<1||maxEntries>10000||report.length>maxEntries||!["MOCK","TOSS"].includes(provider))throw new Error("INVALID_REPORT_BUDGET");
  if(report.some(e=>e.provider!==provider))throw new Error("MIXED_REPORT_PROVIDER");
  const eligible=report.filter(valid);
  const rows=await sql<DbPayment>(`SELECT p.id,p.provider,p.provider_payment_id,p.merchant_payment_ref,p.status,p.requested_amount::text,
    p.approved_amount::text,p.refunded_amount::text,p.currency,
    (SELECT coalesce(sum(r.total_amount),0)::text FROM refunds r WHERE r.payment_id=p.id AND r.status = 'VERIFYING') AS pending_refund_amount
    FROM payments p WHERE p.provider=$1 AND (p.provider_payment_id=ANY($2::text[]) OR p.merchant_payment_ref=ANY($3::text[]))`,
    [provider,eligible.map(e=>e.providerPaymentId),eligible.map(e=>e.merchantPaymentRef)]);
  return rows.map(r=>({id:r.id,provider:r.provider,providerPaymentId:r.provider_payment_id,merchantPaymentRef:r.merchant_payment_ref,status:r.status,requestedAmount:BigInt(r.requested_amount),approvedAmount:r.approved_amount===null?null:BigInt(r.approved_amount),refundedAmount:BigInt(r.refunded_amount),pendingRefundAmount:BigInt(r.pending_refund_amount),currency:r.currency}));
}
