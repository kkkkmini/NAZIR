"use client";
import {useState,useEffect,useRef,type ReactNode} from "react";
import {Modal} from "../ui/primitives";
import {formatElapsed} from "../model/format";
import {receiptSummary} from "../model/receipt-summary";
import {canRejectUnfundedReport} from "../model/manual-order-ux";
import {QuickReceiptApproval} from "./quick-receipt-approval";
import {AmountReviewDialog,AmountReturnAction,type AmountReview} from "./amount-review-dialog";
import {adminClient} from "../api/client";
import {useAdminSession} from "../shell/session";
type Row={id:string;status:string;order_number:string;total_amount:string;customerName:string|null;customerPhone:string|null;depositSenderName:string|null;deposit_due_at:string;hold_expires_at:string;deposit_reported_at:string|null;server_now:string;phase:string};
type Review={id:string;receiptId:string;reason:string;amountWon:string;receivedAt:string;recordedAt:string;allocation:"UNALLOCATED"|"THIS_ORDER"|"OTHER_ORDER";returnStatus:"NONE"|"VERIFYING"|"COMPLETED";returnEligible:boolean;reviewEligible:boolean};
type Reviews={items:Review[];hasMore:boolean};
const ALLOCATION:Record<Review["allocation"],string>={UNALLOCATED:"결제 미연결",THIS_ORDER:"이 주문의 결제에 연결됨",OTHER_ORDER:"다른 주문의 결제에 연결됨"};
type Intake={id:string;kind:"CANCELLATION"|"REFUND";receivedAt:string;recordedAt:string};
type Intakes={items:Intake[];hasMore:boolean};
type Result={kind:"sold"|"already_applied"|"exception";reason?:string;receiptId?:string};
const REASON:Record<string,string>={REVIEW_ONLY:"입금 기록 · 검토 대기",ATTESTED_ORDER_REVIEW:"관리자 확인 주문 · 기존 거래와 중복 여부 확인 필요",LATE:"입금 기한 경과",EARLY:"주문 생성 이전 입금",UNDERPAID:"입금 금액 부족",OVERPAID:"입금 금액 초과",SEATS_RELEASED:"좌석 보호 종료 또는 발권 불가",ALREADY_PAID:"이미 결제된 주문",RECEIPT_ALLOCATED:"다른 주문에 연결된 거래",ACCOUNT_MISMATCH:"수납 계좌 불일치",RECEIPT_REVIEW_OTHER_ORDER:"다른 주문에서도 검토된 거래 · 자동 승인 불가",RECEIPT_RETURN_CLAIMED:"반환 처리 시작된 입금 · 발권 금지",FUTURE:"미래 입금 시각"};
const won=(v:string)=>Number(v).toLocaleString("ko-KR")+"원";
const date=(v:string)=>new Date(v).toLocaleString("ko-KR",{timeZone:"Asia/Seoul"});
const errorText=(e:unknown)=>e instanceof Error?e.message:"요청을 처리하지 못했습니다.";
export function ManualTransferPanel({orderId,onChanged,refreshKey,sessionLabel,seatLabel,sessionId,exceptionOpen,setExceptionOpen,onPayer,onContact,approvedAmount,approvedAt}:{orderId:string;onChanged:()=>void;refreshKey?:number|null;sessionLabel?:string;seatLabel?:string;sessionId?:string;exceptionOpen:boolean;setExceptionOpen:(open:boolean)=>void;onPayer:(payer:string|null)=>void;onContact:(contact:{name:string|null;phone:string|null}|null)=>void;approvedAmount:string|null;approvedAt:string|null}){
 const {can}=useAdminSession();
 const canProcessReturn=can("REFUND_RECORD");
 const [clock,setClock]=useState<number|null>(null);
 useEffect(()=>{const tick=()=>setClock(Date.now());const first=window.setTimeout(tick,0);const timer=window.setInterval(tick,15000);return()=>{clearTimeout(first);clearInterval(timer);};},[]);
 const [approvalOpen,setApprovalOpen]=useState(false);
 const [cancelOpen,setCancelOpen]=useState(false),[intakeOpen,setIntakeOpen]=useState(false);
 const [row,setRow]=useState<Row|null>(null),[error,setError]=useState(""),[refresh,setRefresh]=useState(0),[notice,setNotice]=useState(""),[reviews,setReviews]=useState<Reviews|null>(null),[intakes,setIntakes]=useState<Intakes|null>(null),[amountReview,setAmountReview]=useState<AmountReview|null>(null);
 useEffect(()=>{if(approvalOpen)return;const c=new AbortController();const first=window.setTimeout(async()=>{try{const r=await adminClient().request<{items:Row[];receiptReviews?:Reviews;requestIntakes?:Intakes;amountReview?:AmountReview|null}>("/admin/manual-transfer/queue?orderId="+encodeURIComponent(orderId),{signal:c.signal});if(!c.signal.aborted){setRow(r.items[0]??null);onPayer(r.items[0]?.depositSenderName??null);onContact(r.items[0]?.id===orderId?{name:r.items[0].customerName,phone:r.items[0].customerPhone}:null);setReviews(r.receiptReviews??null);setAmountReview(r.amountReview??null);setIntakes(r.requestIntakes??null);setError("");}}catch(e){if(!c.signal.aborted){setRow(null);onPayer(null);onContact(null);setReviews(null);setAmountReview(null);setIntakes(null);setError(errorText(e));}}},0);return()=>{c.abort();clearTimeout(first);};},[orderId,refresh,refreshKey,approvalOpen,onPayer,onContact]);
 useEffect(()=>{
  if(approvalOpen||!row||row.status!=="PENDING"||row.phase!=="REPORTED")return;
  const remaining=Date.parse(row.hold_expires_at)-Date.parse(row.server_now);
  if(!Number.isFinite(remaining)||remaining<=0)return;
  const timer=window.setTimeout(()=>setRefresh(value=>value+1),remaining+250);
  return ()=>window.clearTimeout(timer);
 },[row,approvalOpen]);
 const active=row?.status==="PENDING";
 const summary=receiptSummary(reviews?.items??[],reviews?.hasMore??false,approvedAmount,row?.total_amount??null);
 const reviewPending=active&&!!reviews?.items.length;
 const short=reviewPending&&summary.complete&&summary.recorded>0&&summary.remaining>0;
 const hasPrior=!!reviews?.items.length||Number(approvedAmount)>0;
 const net=amountReview?Number(amountReview.amountWon)-Number(amountReview.returnedWon):0;
 const target=active?Number(row?.total_amount??0):Number(approvedAmount??0);
 const difference=target-net;
 const returnPending=Number(amountReview?.returnPendingWon??0)>0;
 const rejectAvailable=row?.id===orderId&&canRejectUnfundedReport(row,reviews?.items.length,amountReview?{net,returnPending}:null);
 const pendingCancellation=intakes?.items.find(i=>i.kind==="CANCELLATION");
 const needsReceiptReview=reviews?.items.length!==0||!!amountReview&&(net!==0||returnPending);
 const protectionActive=row?.phase==="REPORTED"&&Date.parse(row.server_now)<Date.parse(row.hold_expires_at);
 function closeCancellation(){setCancelOpen(false);}
 function finishCancellation(message:string){closeCancellation();setNotice(message);refreshReview();}
 const refreshReview=()=>{setRefresh(n=>n+1);onChanged();};
 return <section className="adm-order-payment-work" aria-label="입금 업무"><div className="adm-order-work-body">
 {error&&<div className="adm-order-workline"><p role="alert">{error}</p><button type="button" className="adm-work-action" onClick={()=>setRefresh(n=>n+1)}>다시 조회</button></div>}{notice&&<p role="status">{notice}</p>}
 {!row&&!error&&<p>계좌이체 주문 정보를 확인 중입니다.</p>}
 {row&&<>
 {active&&row.phase==="REPORTED"&&!reviewPending&&!amountReview&&<div className="adm-order-workline adm-order-reported-line"><div><b>입금 확인 필요</b><small title={row.deposit_reported_at?date(row.deposit_reported_at):undefined}>{row.deposit_reported_at?"입금 완료 요청 · "+formatElapsed(row.deposit_reported_at,clock??Date.parse(row.server_now)):"은행 거래 확인 필요"}</small></div>{reviews?.items.length===0&&intakes?.items.length===0&&<QuickReceiptApproval orderId={row.id} amount={row.total_amount} payer={row.depositSenderName} deadline={row.deposit_due_at} customer={row.customerName} sessionLabel={sessionLabel} seatLabel={seatLabel} sessionId={sessionId} onOpenChange={setApprovalOpen} onException={()=>setExceptionOpen(true)} onDone={()=>{setRefresh(n=>n+1);onChanged();}}/>}</div>}
 {active&&row.phase!=="REPORTED"&&row.phase!=="RELEASE_DUE"&&!amountReview&&reviews?.items.length===0&&intakes?.items.length===0&&<QuickReceiptApproval orderId={row.id} amount={row.total_amount} payer={row.depositSenderName} deadline={row.deposit_due_at} customer={row.customerName} sessionLabel={sessionLabel} seatLabel={seatLabel} sessionId={sessionId} onOpenChange={setApprovalOpen} onException={()=>setExceptionOpen(true)} onDone={()=>{setRefresh(n=>n+1);onChanged();}}/>}
 {reviewPending&&<div className="adm-order-review-task"><div><b>{short?"입금 부족":"입금 내역 검토"}</b>{short&&<strong>{won(String(summary.remaining))}</strong>}<small>{row.phase==="REPORTED"?"입금 완료 요청으로 좌석 보호 중":"좌석 상태 확인 필요"}</small><small>{short?"고객에게 직접 연락해 차액 입금을 안내해 주세요.":"고객의 입금 내역을 대조해 주세요."}</small></div><button type="button" className="adm-btn adm-btn-primary" onClick={()=>setExceptionOpen(true)}>{short?"추가 입금 확인":"입금 기록"}</button></div>}
 {amountReview&&<div className="adm-order-review-task"><div><b>{returnPending?"반환 확인 중":difference>0?"입금 부족":difference<0?active?"입금 초과":"반환 필요":active?"입금액 일치":"입금 기록 확인 완료"}</b>{difference!==0&&<strong>{won(String(Math.abs(difference)))}</strong>}<small>누적 입금액 {won(amountReview.amountWon)}{Number(amountReview.returnedWon)>0?" · 반환 "+won(amountReview.returnedWon):""}</small><small>{returnPending?"은행 송금을 재실행하지 말고 완료 여부를 확인해 주세요.":difference>0?"추가 입금 후 누적 입금액을 갱신해 주세요.":active&&difference===0?"입금 기한과 실제 거래를 다시 확인한 뒤 예매를 확정하세요.":""}</small></div>
 {!returnPending&&<button type="button" className="adm-btn" onClick={()=>setExceptionOpen(true)}>입금액 갱신</button>}
 {active&&difference===0&&!returnPending&&row.phase!=="RELEASE_DUE"&&intakes?.items.length===0&&<QuickReceiptApproval orderId={row.id} amount={row.total_amount} payer={row.depositSenderName} deadline={row.deposit_due_at} customer={row.customerName} sessionLabel={sessionLabel} seatLabel={seatLabel} sessionId={sessionId} reviewId={amountReview.id} onOpenChange={setApprovalOpen} onDone={refreshReview}/>}
 {canProcessReturn&&(returnPending||difference<0)&&<AmountReturnAction key={amountReview.id} orderId={row.id} review={amountReview} amount={Math.abs(difference)} onDone={refreshReview}/>}</div>}
 {exceptionOpen&&(reviews?.items.length?<ConfirmReceipt key={row.id} row={row} summary={summary} hasPrior={hasPrior} title={short?"추가 입금 확인":"기존 거래 증빙 기록"} onClose={()=>setExceptionOpen(false)} done={m=>{setExceptionOpen(false);setNotice(m);refreshReview();}}/>:<AmountReviewDialog key={row.id+":"+(amountReview?.id??"new")} orderId={row.id} customer={row.customerName} orderNumber={row.order_number} expected={Number(row.total_amount)} approved={Number(approvedAmount??0)} active={active} review={amountReview} onClose={()=>setExceptionOpen(false)} onDone={result=>{setAmountReview(result);setExceptionOpen(false);setNotice("입금 내역을 저장했습니다.");refreshReview();}}/>)}
 {active&&can("BANK_RECEIPT_APPROVE")&&<button type="button" className="adm-order-text-action justify-self-end underline" aria-haspopup="dialog" onClick={()=>setCancelOpen(true)}>예매 취소</button>}
 {active&&cancelOpen&&can("BANK_RECEIPT_APPROVE")&&(rejectAvailable?
  <RejectUnfundedReport key={row.id} orderId={row.id} onClose={closeCancellation} done={finishCancellation}/>:
  row.phase!=="REPORTED"&&!needsReceiptReview&&pendingCancellation?
  <CancelUnpaid key={row.id} orderId={row.id} intake={pendingCancellation} onClose={closeCancellation} done={finishCancellation}/>:
  <Modal title="예매 취소" onClose={closeCancellation} footer={<button className="adm-btn" type="button" onClick={closeCancellation}>닫기</button>}>
   {needsReceiptReview?<p>입금·반환 기록을 먼저 확인해 주세요.</p>:
    protectionActive?<p>좌석 보호 시간은 {date(row.hold_expires_at)}까지입니다. 보호가 끝난 뒤 은행 내역을 확인해 미입금 주문을 취소할 수 있습니다.</p>:
    <><p>은행 내역과 고객의 취소 요청을 확인한 뒤 진행해 주세요.</p><RequestIntake cancellationOnly row={row} intakes={intakes} done={m=>{setNotice(m);setRefresh(n=>n+1);}}/></>}
   {row.phase==="REPORTED"&&<button type="button" className="adm-order-text-action mt-3" onClick={()=>{closeCancellation();setIntakeOpen(true);}}>고객 취소 요청 접수 →</button>}
  </Modal>)}
 <section aria-label="입금 내역" className="adm-order-receipt-history">
 <div className="adm-order-section-head"><h3>입금 내역</h3>{!active&&!amountReview&&<button type="button" className="adm-order-text-action" onClick={()=>setExceptionOpen(true)}>예외 입금 기록</button>}{active&&!reviewPending&&!amountReview&&(row.phase==="RELEASE_DUE"||!row.depositSenderName||!!intakes?.items.length||reviews?.items.length!==0||intakes?.items.length!==0)&&<button type="button" className="adm-order-text-action" onClick={()=>setExceptionOpen(true)}>예외 입금 기록</button>}</div>
 {Number(approvedAmount)>0&&<div className="adm-order-receipt-entry"><div><b>결제 승인</b><small>{approvedAt?date(approvedAt):"입금 확인 완료"}</small></div><strong>{won(approvedAmount!)}</strong></div>}
 {approvedAmount==="0"&&!reviews?.items.length&&!amountReview&&<p className="muted">확인된 입금 내역 없음</p>}
 {summary.recorded>0&&<dl className="adm-order-ledger adm-order-receipt-summary"><dt>{summary.complete?"검토 중인 입금 합계":"표시된 검토 기록 합계"}</dt><dd>{won(String(summary.recorded))}</dd>{active&&summary.complete&&<><dt>{summary.remaining>0?"부족 금액":"차액"}</dt><dd>{won(String(Math.abs(summary.remaining)))}</dd></>}</dl>}
 {reviews?.items.filter((r,i,all)=>all.findIndex(x=>x.receiptId===r.receiptId)===i).map(r=><article key={r.receiptId} className="adm-order-receipt-record"><div className="adm-order-receipt-entry"><div><b>{REASON[r.reason]??"입금 검토 필요"}</b><small>{date(r.receivedAt)}</small></div><strong>{won(r.amountWon)}</strong></div><p>{ALLOCATION[r.allocation]}{r.returnStatus==="COMPLETED"?" · 반환 완료":r.returnStatus==="VERIFYING"?" · 반환 확인 중":""}</p>{canProcessReturn&&<ExceptionReturn key={r.receiptId+":"+r.returnStatus} orderId={row.id} review={r} done={m=>{setNotice(m);setRefresh(n=>n+1);onChanged();}}/>}</article>)}
 {reviews?.hasMore&&<p className="muted">최근 50건만 표시합니다.</p>}</section>
 {!!intakes?.items.length&&!intakeOpen&&<button type="button" className="adm-work-action self-start" onClick={()=>setIntakeOpen(true)}>고객 요청 기록 보기 →</button>}{intakeOpen&&<Modal title="고객 요청 기록" onClose={()=>setIntakeOpen(false)} footer={<button type="button" className="adm-btn" onClick={()=>setIntakeOpen(false)}>닫기</button>}><RequestIntake key={"intake:"+row.id+":"+row.status} row={row} intakes={intakes} done={m=>{setNotice(m);setRefresh(n=>n+1);}}/></Modal>}
 {row.status==="PENDING"&&row.phase==="REPORTED"&&Date.parse(row.server_now)>=Date.parse(row.hold_expires_at)&&((amountReview&&!returnPending&&net>0)||reviews&&!reviews.hasMore&&reviews.items.length>0&&reviews.items.every(r=>r.allocation==="UNALLOCATED"&&["UNDERPAID","OVERPAID","LATE","REVIEW_ONLY"].includes(r.reason)))&&<CloseMismatch orderId={row.id} done={m=>{setNotice(m);setRefresh(n=>n+1);onChanged();}}/>}
 {row.status==="PENDING"&&row.phase==="RELEASE_DUE"&&<ExpireDue orderId={row.id} done={m=>{setNotice(m);setRefresh(n=>n+1);onChanged();}}/>}

</>}
 </div></section>;
}
export function ConfirmReceipt({row,summary,hasPrior,title,onClose,done,submitReceipt}:{row:Row;summary:ReturnType<typeof receiptSummary>;hasPrior:boolean;title:string;onClose:()=>void;done:(m:string)=>void;submitReceipt?:(body:{orderId:string;amountWon:number;receivedAt:string;transactionReference:string;recordOnly?:boolean})=>Promise<Result>}){
 const [ref,setRef]=useState(""),[amount,setAmount]=useState(""),[time,setTime]=useState(""),[verified,setVerified]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const inFlight=useRef(false);
 const [completed,setCompleted]=useState(false);
 const entered=Number(amount),validAmount=Number.isSafeInteger(entered)&&entered>0;
 const next=summary.approved+summary.recorded+(validAmount?entered:0),difference=Number(row.total_amount)-next;
 const onTime=!!time&&Date.parse((time.length===16?time+":00":time)+"+09:00")<Date.parse(row.deposit_due_at);
 const mayIssue=!hasPrior&&row.status==="PENDING"&&row.phase!=="RELEASE_DUE"&&entered===Number(row.total_amount)&&onTime;
 async function confirm(){
 if(inFlight.current||!verified||completed||!validAmount||!ref.trim()||!time)return;inFlight.current=true;setBusy(true);setError("");
 try{
 const receivedAt=time.length===16?time+":00+09:00":time+"+09:00";
 const body={orderId:row.id,amountWon:Number(amount),receivedAt,transactionReference:ref,...(hasPrior&&row.status==="PENDING"?{recordOnly:true}:{})};
 const r=submitReceipt?await submitReceipt(body):await adminClient().request<Result>("/admin/manual-transfer/confirm",{method:"POST",body});
 if(r.kind==="sold"){setCompleted(true);done("입금 확인 및 예매 확정이 완료되었습니다.");}
 else if(r.kind==="already_applied"){setCompleted(true);done("이미 이 주문의 결제에 연결된 거래입니다. 새 발권이나 환불을 실행하지 않았습니다.");}
 else if(r.kind==="exception"){setVerified(false);const message=(REASON[r.reason??""]??"검토 필요")+" · 입금 기록은 보존했으며 자동 발권하지 않았습니다.";done(message);}
 else throw Error("처리 결과를 확인하지 못했습니다.");
 }catch(e){setError(errorText(e)+" 같은 거래 정보로 다시 확인할 수 있습니다.");}finally{setBusy(false);inFlight.current=false;}}
 const ready=validAmount&&verified&&!!ref.trim()&&!!time&&!busy&&!completed;
 return <Modal title={title} description="실제 거래를 기록하고 예매 금액과의 차이를 확인합니다." busy={busy} onClose={onClose} footer={<div className="adm-pay-footer"><button type="button" className="adm-btn" data-close disabled={busy} onClick={onClose}>취소</button><button form="receipt-exception-form" type="submit" className="adm-btn adm-btn-primary" disabled={!ready}>{busy?"기록 중…":mayIssue?"입금 확인 및 예매 확정":"입금 내역 저장"}</button></div>}>
 <form id="receipt-exception-form" className="adm-pay-review adm-pay-exception" onSubmit={e=>{e.preventDefault();void confirm();}}>
 <div className="adm-pay-context"><b>{row.customerName??"—"}</b><span>{row.order_number}</span></div>
 <section className="adm-pay-exception-money"><div className="adm-pay-expected"><span>예매 금액</span><b>{won(row.total_amount)}</b></div>{hasPrior&&<div className="adm-pay-expected"><span>기존 확인·검토 금액</span><b>{won(String(summary.approved+summary.recorded))}</b></div>}<label htmlFor="receipt-amount">{hasPrior?"추가 입금액":"실제 입금액"}</label><div className="adm-pay-amount-field"><input id="receipt-amount" className="adm-input" required type="text" inputMode="numeric" value={amount?Number(amount).toLocaleString("ko-KR"):""} disabled={busy||completed} onChange={e=>{setAmount(e.target.value.replace(/[^0-9]/g,"").slice(0,12));setVerified(false);}} placeholder="0"/><span>원</span></div>
 {validAmount&&summary.complete?<div className="adm-pay-difference" data-tone={difference===0?"match":"mismatch"}><span>{difference>0?"부족 금액":difference<0?"초과 금액":"금액 일치"}</span><b>{won(String(Math.abs(difference)))}</b></div>:<p className="adm-pay-neutral">{summary.complete?"입금액을 입력하면 차액이 표시됩니다.":"일부 거래를 확인할 수 없어 전체 합계를 표시하지 않습니다."}</p>}</section>
 <fieldset className="adm-pay-evidence" disabled={busy||completed}><legend>거래 정보 <small>중복 방지에 필요</small></legend><div className="adm-pay-evidence-grid"><div className="adm-field"><label htmlFor="receipt-reference">거래 식별번호</label><input id="receipt-reference" className="adm-input" required maxLength={100} value={ref} onChange={e=>{setRef(e.target.value);setVerified(false);}} placeholder="은행 거래번호"/></div><div className="adm-field"><label htmlFor="receipt-time">입금 시각 (한국 시간)</label><input id="receipt-time" className="adm-input" required type="datetime-local" step="1" value={time} onChange={e=>{setTime(e.target.value);setVerified(false);}}/></div></div></fieldset>
 <label className="adm-pay-check" data-checked={verified}><input type="checkbox" checked={verified} disabled={busy||completed} onChange={e=>setVerified(e.target.checked)}/><span><b>실제 입금 내역을 확인했습니다.</b><small>금액과 거래 정보가 정확하며 이미 처리한 거래가 아닙니다.</small></span></label>
 {hasPrior&&row.status==="PENDING"&&<p className="adm-pay-neutral">합산 금액은 검토용이며, 자동 발권하지 않습니다.</p>}
 {error&&<p className="adm-pay-error" role="alert">{error}</p>}
 </form></Modal>;
}

function RequestIntake({row,intakes,done,cancellationOnly=false}:{row:Row;intakes:Intakes|null;done:(m:string)=>void;cancellationOnly?:boolean}){
 const [kind,setKind]=useState<"CANCELLATION"|"REFUND">(row.status==="PAID"?"REFUND":"CANCELLATION"),[time,setTime]=useState(""),[verified,setVerified]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const lock=useRef(false);
 async function submit(){
 if(lock.current||!verified)return;
 lock.current=true;setBusy(true);setError("");
 try{
 const receivedAt=new Date((time.length===16?time+":00":time)+"+09:00").toISOString();
 const result=await adminClient().request<{id:string;changed:boolean}>("/admin/manual-transfer/refund-intake",{method:"POST",body:{orderId:row.id,kind,receivedAt}});
 setVerified(false);setTime("");done(result.changed?"고객 요청 접수 기록을 저장했습니다. 취소·환불은 실행하지 않았습니다.":"이미 같은 접수 기록이 있습니다.");
 }catch(e){setError(errorText(e));}finally{lock.current=false;setBusy(false);}
 }
 return <section className="flex flex-col gap-2 border-t pt-3" aria-label="취소 및 환불 접수">
 <h3 className="font-semibold">{cancellationOnly?"고객 취소 요청 접수":"취소·환불 요청 접수"}</h3>
 <p>고객이 실제로 요청한 내용을 기록합니다. 승인, 송금, 티켓 무효화, 좌석 반환은 아직 실행되지 않습니다.</p>
 {intakes?.items.map(i=><p key={i.id}>{i.kind==="REFUND"?"환불 요청":"취소 요청"} · {date(i.receivedAt)} · 접수 기록</p>)}
 {intakes?.hasMore&&<p>최근 50건만 표시합니다.</p>}
 <form className="flex flex-col gap-2 pt-2" onSubmit={e=>{e.preventDefault();void submit();}}>
 {!cancellationOnly&&<label>요청 유형<select className="adm-input block w-full" value={kind} disabled={busy} onChange={e=>{setKind(e.target.value==="REFUND"?"REFUND":"CANCELLATION");setVerified(false);}}><option value="CANCELLATION">취소 요청</option><option value="REFUND">환불 요청</option></select></label>}
 <label>실제 접수 시각(한국 시간)<input type="datetime-local" step="1" required className="adm-input block w-full" value={time} disabled={busy} onChange={e=>{setTime(e.target.value);setVerified(false);}}/></label>
 <label><input type="checkbox" checked={verified} disabled={busy} onChange={e=>setVerified(e.target.checked)}/> 해당 주문에 대한 고객의 실제 요청을 확인했습니다.</label>
 {error&&<p role="alert">{error}</p>}
 <button type="submit" className="adm-btn" disabled={busy||!verified}>{busy?"저장 중…":"접수 기록 저장"}</button>
 </form></section>;
}

function ExpireDue({orderId,done}:{orderId:string;done:(m:string)=>void}){
 const [busy,setBusy]=useState(false),[error,setError]=useState("");
 const lock=useRef(false);
 async function expire(){if(lock.current)return;lock.current=true;setBusy(true);setError("");
 try{const result=await adminClient().request<{kind:string;seats?:number}>("/admin/manual-transfer/expire",{method:"POST",body:{orderId}});
 if(result.kind==="expired")done(`보호 시간 종료 · ${result.seats??0}석 반환 완료`);
 else if(result.kind==="not_due")done("보호 시간 또는 입금 완료 요청 상태가 바뀌었습니다. 좌석을 반환하지 않았습니다.");
 else if(result.kind==="not_pending")done("이미 주문 상태가 변경되었습니다. 새로 확인합니다.");
 else setError("자동 반환할 수 없는 주문입니다. 입금·좌석 상태를 검토해 주세요.");
 }catch(e){setError(errorText(e));}finally{lock.current=false;setBusy(false);}}
 return <div className="rounded border p-3 flex flex-col gap-2"><p>20분 보호 시간이 끝났고 입금 완료 요청이 없는 주문입니다. 입금 완료 요청이 접수됐다면 서버가 반환을 차단합니다.</p><button className="adm-btn" type="button" disabled={busy} onClick={()=>void expire()}>{busy?"확인 중…":"만료 확인 및 좌석 반환"}</button>{error&&<p role="alert">{error}</p>}</div>;
}

function WorkActionDialog({title,busy,children}:{title:string;busy:boolean;children:ReactNode}){
 const [open,setOpen]=useState(false);
 return <><button type="button" className="adm-btn adm-btn-sm" onClick={()=>setOpen(true)}>{title}</button>{open&&<Modal title={title} busy={busy} onClose={()=>{if(!busy)setOpen(false)}} footer={<button type="button" className="adm-btn" disabled={busy} onClick={()=>setOpen(false)}>닫기</button>}>{children}</Modal>}</>;
}
function ExceptionReturn({orderId,review:r,done}:{orderId:string;review:Review;done:(m:string)=>void}){
 const [checked,setChecked]=useState(false),[reference,setReference]=useState(""),[amount,setAmount]=useState(""),[time,setTime]=useState(""),[busy,setBusy]=useState(false),[sent,setSent]=useState(false),[error,setError]=useState("");const lock=useRef(false);
 async function act(){if(lock.current||!checked||sent)return;lock.current=true;setBusy(true);setError("");
 try{const action=r.returnStatus==="NONE"?"claim":"verify";const result=await adminClient().request<{status:string;changed:boolean}>("/admin/manual-transfer/exception-return",{method:"POST",body:{action,orderId,receiptId:r.receiptId,...(action==="verify"?{transactionReference:reference,amountWon:Number(amount),sentAt:new Date((time.length===16?time+":00":time)+"+09:00").toISOString()}:{})}});setSent(true);done(result.status==="COMPLETED"?"예외 입금 반환 증빙 기록 완료 · 기존 주문 및 티켓은 변경하지 않았습니다.":"반환 처리 시작 기록 완료 · 이 화면에서는 송금되지 않습니다.");}catch(e){setError(errorText(e)+" 결과가 불확실하면 다시 송금하지 마세요.");}finally{lock.current=false;setBusy(false);}}
 if(r.returnStatus==="COMPLETED")return <p className="font-semibold">미연결 입금 반환 완료</p>;
 if(!r.returnEligible)return <p>주문·입금 연결 또는 주문 종료 상태를 검토해야 합니다. 반환 처리 불가.</p>;
 return <WorkActionDialog title={r.returnStatus==="NONE"?"미연결 입금 반환 처리":"반환 증빙 확인"} busy={busy}><form className="flex flex-col gap-2 pt-2" onSubmit={e=>{e.preventDefault();void act();}}><p>이 화면에서는 송금되지 않습니다. 반환 대상 {won(r.amountWon)}</p>
 {r.returnStatus==="VERIFYING"&&<><label>송금 참조번호<input className="adm-input block w-full" required maxLength={100} value={reference} disabled={busy||sent} onChange={e=>{setReference(e.target.value);setChecked(false);}}/></label><label>송금 금액(원)<input type="number" min="1" step="1" required className="adm-input block w-full" value={amount} disabled={busy||sent} onChange={e=>{setAmount(e.target.value);setChecked(false);}}/></label><label>송금 시각(한국 시간)<input type="datetime-local" step="1" required className="adm-input block w-full" value={time} disabled={busy||sent} onChange={e=>{setTime(e.target.value);setChecked(false);}}/></label></>}
 <label><input type="checkbox" checked={checked} disabled={busy||sent} onChange={e=>setChecked(e.target.checked)}/> 대상 입금과 {r.returnStatus==="NONE"?"반환 처리 시작":"반환 증빙"}을 확인했습니다.</label><button className="adm-btn" type="submit" disabled={busy||sent||!checked||(r.returnStatus==="VERIFYING"&&Number(amount)!==Number(r.amountWon))}>{busy?"처리 중…":r.returnStatus==="NONE"?"반환 처리 시작":"반환 증빙 기록 완료"}</button>{error&&<p role="alert">{error}</p>}</form></WorkActionDialog>;
}

function CancelUnpaid({orderId,intake,done,onClose}:{orderId:string;intake:Intake;done:(m:string)=>void;onClose:()=>void}){
 const [checked,setChecked]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");const lock=useRef(false);
 async function cancel(){if(lock.current||!checked)return;lock.current=true;setBusy(true);setError("");
 try{const r=await adminClient().request<{status:string;releasedSeats:number;changed:boolean}>("/admin/manual-transfer/cancel",{method:"POST",body:{orderId,intakeId:intake.id,bankChecked:true}});done(r.changed?`미입금 주문 ${r.status==="EXPIRED"?"만료":"취소"} · ${r.releasedSeats}석 반환 완료`:"이미 종료된 주문입니다.");}catch(e){setError(errorText(e));}finally{lock.current=false;setBusy(false);}}
 return <Modal title="미입금 주문 취소" busy={busy} onClose={onClose} footer={<button type="button" className="adm-btn" disabled={busy} onClick={onClose}>닫기</button>}><div className="flex flex-col gap-2 pt-2"><p>고객 취소 요청 접수 · {date(intake.receivedAt)}. 은행 내역에 입금이 없는 경우만 처리합니다. 이후 입금은 별도 예외 처리합니다.</p><label><input type="checkbox" checked={checked} disabled={busy} onChange={e=>setChecked(e.target.checked)}/> 고객 요청과 미입금 내역을 확인했습니다.</label><button className="adm-btn" disabled={busy||!checked} type="button" onClick={()=>void cancel()}>{busy?"처리 중…":"미입금 주문 취소 및 좌석 반환"}</button>{error&&<p role="alert">{error}</p>}</div></Modal>;
}

function RejectUnfundedReport({orderId,done,onClose}:{orderId:string;done:(m:string)=>void;onClose:()=>void}){
 const [checked,setChecked]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");const lock=useRef(false);
 async function reject(){if(lock.current||!checked)return;lock.current=true;setBusy(true);setError("");
 try{const r=await adminClient().request<{changed:boolean;releasedSeats:number}>("/admin/manual-transfer/reject-report",{method:"POST",body:{orderId,bankChecked:true}});done(r.changed?"미입금 확인 · 주문 취소 및 "+r.releasedSeats+"석 반환 완료":"이미 처리된 주문입니다.");}catch(e){setError(errorText(e));}finally{lock.current=false;setBusy(false);}}
 return <Modal title="미입금 확인 및 주문 취소" description="입금 완료 요청이 접수되었지만 보호 시간이 지난 주문입니다." busy={busy} onClose={onClose} footer={<div className="adm-pay-footer"><button type="button" className="adm-btn" data-close disabled={busy} onClick={onClose}>닫기</button><button type="button" className="adm-btn adm-btn-danger" disabled={busy||!checked} onClick={()=>void reject()}>{busy?"처리 중…":"주문 취소 및 좌석 반환"}</button></div>}><div className="adm-pay-review"><p>실제 입금이 없을 때만 취소하세요. 입금이 불확실하거나 금액이 다르면 입금 예외로 기록해 주세요.</p><label className="adm-pay-check" data-checked={checked}><input type="checkbox" checked={checked} disabled={busy} onChange={e=>setChecked(e.target.checked)}/><span><b>은행 거래 내역을 대조했고 실제 입금이 없음을 확인했습니다.</b><small>주문이 취소되고 좌석은 다시 판매 가능해집니다.</small></span></label>{error&&<p role="alert">{error}</p>}</div></Modal>;
}

function CloseMismatch({orderId,done}:{orderId:string;done:(m:string)=>void}){
 const [checked,setChecked]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");const lock=useRef(false);
 async function close(){if(lock.current||!checked)return;lock.current=true;setBusy(true);setError("");
 try{const r=await adminClient().request<{changed:boolean;releasedSeats:number}>("/admin/manual-transfer/close-exception",{method:"POST",body:{orderId,bankChecked:true}});done(r.changed?"예외 주문 종료 · "+r.releasedSeats+"석 반환. 입금 반환 증빙은 별도 처리하세요.":"이미 종료되었습니다.");}catch(e){setError(errorText(e));}finally{lock.current=false;setBusy(false);}}
 return <WorkActionDialog title="입금 불일치 주문 종료" busy={busy}><div className="flex flex-col gap-2 pt-2"><p>입금 내역과 고객 요청을 대조한 뒤 발권하지 않고 종료합니다. 실제 송금은 하지 않습니다. 입금 반환은 종료 후 별도로 처리합니다.</p><label><input type="checkbox" checked={checked} disabled={busy} onChange={e=>setChecked(e.target.checked)}/> 정상 발권 대상이 아님과 반환 대상 거래를 확인했습니다.</label><button type="button" className="adm-btn" disabled={busy||!checked} onClick={()=>void close()}>{busy?"처리 중…":"예외 주문 종료 및 좌석 반환"}</button>{error&&<p role="alert">{error}</p>}</div></WorkActionDialog>;
}
