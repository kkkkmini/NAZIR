/** Pure guard only. The eventual recovery transaction must re-read under global locks. */
export function releaseEligibility(orderStatus:string,confirmedPaymentId:string|null,payments:readonly {status:string;role:string|null}[],holds:readonly {status:string}[]):'ELIGIBLE'|'PAYMENT_IN_PROGRESS'|'INCONSISTENT' {
  if(orderStatus!=='REVIEW_REQUIRED'||confirmedPaymentId!==null||payments.length===0||holds.length===0)return 'INCONSISTENT';
  if(payments.some(p=>['READY','CONFIRMING','UNKNOWN'].includes(p.status)))return 'PAYMENT_IN_PROGRESS';
  if(payments.some(p=>p.status==='SUCCEEDED'?p.role!=='EXCESS':!['FAILED','CANCELED'].includes(p.status)||p.role!==null))return 'INCONSISTENT';
  if(!payments.some(p=>p.status==='SUCCEEDED'&&p.role==='EXCESS')||holds.some(h=>h.status!=='CONFIRMING'))return 'INCONSISTENT';
  return 'ELIGIBLE';
}
