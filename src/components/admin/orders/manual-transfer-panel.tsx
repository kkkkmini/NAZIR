"use client";
import {useState,useEffect,useRef,type ReactNode} from "react";
import {Modal} from "../ui/primitives";
import {formatElapsed} from "../model/format";
import {QuickReceiptApproval} from "./quick-receipt-approval";
import {adminClient} from "../api/client";
import {useAdminSession} from "../shell/session";
type Row={id:string;status:string;order_number:string;total_amount:string;customerName:string|null;customerPhone:string|null;depositSenderName:string|null;deposit_due_at:string;hold_expires_at:string;deposit_reported_at:string|null;server_now:string;phase:string};
type Review={id:string;receiptId:string;reason:string;amountWon:string;receivedAt:string;recordedAt:string;allocation:"UNALLOCATED"|"THIS_ORDER"|"OTHER_ORDER";returnStatus:"NONE"|"VERIFYING"|"COMPLETED";returnEligible:boolean};
type Reviews={items:Review[];hasMore:boolean};
const ALLOCATION:Record<Review["allocation"],string>={UNALLOCATED:"결제 미연결",THIS_ORDER:"이 주문의 결제에 연결됨",OTHER_ORDER:"다른 주문의 결제에 연결됨"};
type Intake={id:string;kind:"CANCELLATION"|"REFUND";receivedAt:string;recordedAt:string};
type Intakes={items:Intake[];hasMore:boolean};
type Result={kind:"sold"|"already_applied"|"exception";reason?:string;receiptId?:string};
const REASON:Record<string,string>={ATTESTED_ORDER_REVIEW:"관리자 확인 주문 · 기존 거래와 중복 여부 확인 필요",LATE:"입금 기한 경과",EARLY:"주문 생성 이전 입금",UNDERPAID:"입금 금액 부족",OVERPAID:"입금 금액 초과",SEATS_RELEASED:"좌석 보호 종료 또는 발권 불가",ALREADY_PAID:"이미 결제된 주문",RECEIPT_ALLOCATED:"다른 주문에 연결된 거래",ACCOUNT_MISMATCH:"수납 계좌 불일치",RECEIPT_REVIEW_OTHER_ORDER:"다른 주문에서도 검토된 거래 · 자동 승인 불가",RECEIPT_RETURN_CLAIMED:"반환 처리 시작된 입금 · 발권 금지",FUTURE:"미래 입금 시각"};
const won=(v:string)=>Number(v).toLocaleString("ko-KR")+"원";
const date=(v:string)=>new Date(v).toLocaleString("ko-KR",{timeZone:"Asia/Seoul"});
const errorText=(e:unknown)=>e instanceof Error?e.message:"요청을 처리하지 못했습니다.";
export function ManualTransferPanel({orderId,onChanged,refreshKey,sessionLabel,seatLabel,exceptionOpen,setExceptionOpen,intakeOpen,setIntakeOpen,onPayer}:{orderId:string;onChanged:()=>void;refreshKey?:number|null;sessionLabel?:string;seatLabel?:string;exceptionOpen:boolean;setExceptionOpen:(open:boolean)=>void;intakeOpen:boolean;setIntakeOpen:(open:boolean)=>void;onPayer:(payer:string|null)=>void}){
 const {me}=useAdminSession();
 const [clock,setClock]=useState<number|null>(null);
 useEffect(()=>{const tick=()=>setClock(Date.now());const first=window.setTimeout(tick,0);const timer=window.setInterval(tick,15000);return()=>{clearTimeout(first);clearInterval(timer);};},[]);
 const [approvalOpen,setApprovalOpen]=useState(false),[exceptionBusy,setExceptionBusy]=useState(false);
 const [row,setRow]=useState<Row|null>(null),[error,setError]=useState(""),[refresh,setRefresh]=useState(0),[notice,setNotice]=useState(""),[reviews,setReviews]=useState<Reviews|null>(null),[intakes,setIntakes]=useState<Intakes|null>(null);
 useEffect(()=>{if(me.role!=="SUPER_ADMIN"||approvalOpen)return;const c=new AbortController();const first=window.setTimeout(async()=>{try{const r=await adminClient().request<{items:Row[];receiptReviews?:Reviews;requestIntakes?:Intakes}>("/admin/manual-transfer/queue?orderId="+encodeURIComponent(orderId),{signal:c.signal});if(!c.signal.aborted){setRow(r.items[0]??null);onPayer(r.items[0]?.depositSenderName??null);setReviews(r.receiptReviews??null);setIntakes(r.requestIntakes??null);setError("");}}catch(e){if(!c.signal.aborted){setRow(null);onPayer(null);setReviews(null);setIntakes(null);setError(errorText(e));}}},0);return()=>{c.abort();clearTimeout(first);};},[orderId,refresh,refreshKey,me.role,approvalOpen,onPayer]);
 if(me.role!=="SUPER_ADMIN")return null;
 const hasRecords=!!reviews?.items.length||!!intakes?.items.length;
 const active=row?.status==="PENDING";
 if(row&&!active&&!hasRecords&&!error&&!notice&&!exceptionOpen&&!intakeOpen)return null;
 return <section className="adm-order-payment-work" aria-label="입금 업무"><div className="adm-order-work-body">
 {error&&<div className="adm-order-workline"><p role="alert">{error}</p><button type="button" className="adm-work-action" onClick={()=>setRefresh(n=>n+1)}>다시 조회</button></div>}{notice&&<p role="status">{notice}</p>}
 {!row&&!error&&<p>계좌이체 주문 정보를 확인 중입니다.</p>}
 {row&&<>
 {active&&row.phase==="REPORTED"&&<div className="adm-order-workline adm-order-reported-line"><div><b>입금 확인 필요</b><small title={row.deposit_reported_at?date(row.deposit_reported_at):undefined}>{row.deposit_reported_at?"입금 완료 요청 · "+formatElapsed(row.deposit_reported_at,clock??Date.parse(row.server_now)):"은행 거래 확인 필요"}</small></div>{reviews?.items.length===0&&intakes?.items.length===0&&<QuickReceiptApproval compact={row.phase!=="REPORTED"} orderId={row.id} amount={row.total_amount} payer={row.depositSenderName} deadline={row.deposit_due_at} customer={row.customerName} sessionLabel={sessionLabel} seatLabel={seatLabel} onOpenChange={setApprovalOpen} onException={()=>setExceptionOpen(true)} onDone={()=>{setRefresh(n=>n+1);onChanged();}}/>}</div>}
 {active&&row.phase!=="REPORTED"&&row.phase!=="RELEASE_DUE"&&reviews?.items.length===0&&intakes?.items.length===0&&<QuickReceiptApproval compact={row.phase!=="REPORTED"} orderId={row.id} amount={row.total_amount} payer={row.depositSenderName} deadline={row.deposit_due_at} customer={row.customerName} sessionLabel={sessionLabel} seatLabel={seatLabel} onOpenChange={setApprovalOpen} onException={()=>setExceptionOpen(true)} onDone={()=>{setRefresh(n=>n+1);onChanged();}}/>}
 {exceptionOpen&&<Modal title="입금 내역 확인" description="격리 테스트에서는 가상 거래만 기록합니다." busy={exceptionBusy} onClose={()=>setExceptionOpen(false)} footer={<button type="button" className="adm-btn" disabled={exceptionBusy} onClick={()=>setExceptionOpen(false)}>닫기</button>}><ConfirmReceipt key={row.id} row={row} onBusy={setExceptionBusy} done={m=>{setExceptionOpen(false);setNotice(m);setRefresh(n=>n+1);onChanged();}}/></Modal>}
 {reviews&&reviews.items.length>0&&<section aria-label="입금 예외 기록" className="flex flex-col gap-2">
 <div className="adm-order-section-head"><h3 className="font-semibold">입금 내역 확인</h3><button type="button" className="adm-order-text-action" onClick={()=>setExceptionOpen(true)}>추가 입금 기록 ›</button></div><p className="muted">고객에게 직접 연락해 입금 내역을 확인해 주세요. 미연결 거래의 반환은 티켓 환불과 별개입니다.</p>
 {reviews.items.map(r=><article key={r.id} className="rounded border p-3"><strong>{REASON[r.reason]??"입금 검토 필요"} · {won(r.amountWon)}</strong><p>입금 {date(r.receivedAt)} · 기록 {date(r.recordedAt)}</p><p>{ALLOCATION[r.allocation]??"결제 연결 상태 확인 필요"}</p><p className="muted adm-record-id">기록 번호 {r.receiptId}</p>{reviews.items.find(x=>x.receiptId===r.receiptId)?.id===r.id&&<ExceptionReturn key={r.receiptId+":"+r.returnStatus} orderId={row.id} review={r} done={m=>{setNotice(m);setRefresh(n=>n+1);onChanged();}}/>}</article>)}
 {reviews.hasMore&&<p>최근 50건만 표시합니다. 추가 기록은 감사 로그에서 확인해 주세요.</p>}</section>}
 {!!intakes?.items.length&&!intakeOpen&&<button type="button" className="adm-work-action self-start" onClick={()=>setIntakeOpen(true)}>고객 요청 기록 보기 →</button>}{intakeOpen&&<Modal title="고객 요청 기록" onClose={()=>setIntakeOpen(false)} footer={<button type="button" className="adm-btn" onClick={()=>setIntakeOpen(false)}>닫기</button>}><RequestIntake key={"intake:"+row.id+":"+row.status} row={row} intakes={intakes} done={m=>{setNotice(m);setRefresh(n=>n+1);}}/></Modal>}
 {row.status==="PENDING"&&!row.deposit_reported_at&&reviews?.items.length===0&&intakes?.items.some(i=>i.kind==="CANCELLATION")&&<CancelUnpaid orderId={row.id} intakes={intakes.items.filter(i=>i.kind==="CANCELLATION")} done={m=>{setNotice(m);setRefresh(n=>n+1);onChanged();}}/>}
 {row.status==="PENDING"&&row.phase==="REPORTED"&&Date.parse(row.server_now)>=Date.parse(row.hold_expires_at)&&reviews?.items.length===0&&<RejectUnfundedReport orderId={row.id} done={m=>{setNotice(m);setRefresh(n=>n+1);onChanged();}}/>}
 {row.status==="PENDING"&&row.phase==="REPORTED"&&Date.parse(row.server_now)>=Date.parse(row.hold_expires_at)&&reviews&&!reviews.hasMore&&reviews.items.length>0&&reviews.items.every(r=>r.allocation==="UNALLOCATED"&&["UNDERPAID","OVERPAID","LATE"].includes(r.reason))&&<CloseMismatch orderId={row.id} done={m=>{setNotice(m);setRefresh(n=>n+1);onChanged();}}/>}
 {row.status==="PENDING"&&row.phase==="RELEASE_DUE"&&<ExpireDue orderId={row.id} done={m=>{setNotice(m);setRefresh(n=>n+1);onChanged();}}/>}

</>}
 </div></section>;
}
function ConfirmReceipt({row,done,onBusy}:{row:Row;done:(m:string)=>void;onBusy:(busy:boolean)=>void}){
 const [ref,setRef]=useState(""),[amount,setAmount]=useState(row.status==="PENDING"?row.total_amount:""),[time,setTime]=useState(""),[verified,setVerified]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const inFlight=useRef(false);
 const [completed,setCompleted]=useState(false);
 const amountMatches=Number(amount)===Number(row.total_amount),onTime=!!time&&Date.parse((time.length===16?time+":00":time)+"+09:00")<Date.parse(row.deposit_due_at),mayIssue=row.status==="PENDING"&&row.phase!=="RELEASE_DUE"&&amountMatches&&onTime;
 async function confirm(){
 if(inFlight.current||!verified||completed)return;inFlight.current=true;setBusy(true);onBusy(true);setError("");
 try{
 const receivedAt=time.length===16?time+":00+09:00":time+"+09:00";
 const r=await adminClient().request<Result>("/admin/manual-transfer/confirm",{method:"POST",body:{orderId:row.id,amountWon:Number(amount),receivedAt,transactionReference:ref}});
 if(r.kind==="sold"){setCompleted(true);done("입금 확인 및 예매 확정이 완료되었습니다.");}
 else if(r.kind==="already_applied"){setCompleted(true);done("이미 이 주문의 결제에 연결된 거래입니다. 새 발권이나 환불을 실행하지 않았습니다.");}
 else if(r.kind==="exception"){setVerified(false);const message=(REASON[r.reason??""]??"검토 필요")+" · 입금 기록은 보존했으며 자동 발권하지 않았습니다.";done(message);}
 else throw Error("처리 결과를 확인하지 못했습니다.");
 }catch(e){setError(errorText(e)+" 같은 거래 정보로 다시 확인할 수 있습니다.");}finally{setBusy(false);onBusy(false);inFlight.current=false;}}
 return <form className="adm-manual-form" onSubmit={e=>{e.preventDefault();void confirm();}}>
 <dl className="adm-order-ledger"><dt>입금자</dt><dd>{row.depositSenderName??"—"}</dd><dt>예매 금액</dt><dd>{won(row.total_amount)}</dd></dl>
 <div className="adm-field"><label htmlFor="receipt-amount">실제 입금액 (원)</label><input id="receipt-amount" className="adm-input adm-order-receipt-amount" required type="number" min="1" step="1" value={amount} disabled={busy||completed} onChange={e=>{setAmount(e.target.value);setVerified(false);}}/></div>
 <div className="adm-order-cancel-total"><span>{row.status!=="PENDING"?"추가 입금액":Number(amount)<Number(row.total_amount)?"부족 금액":Number(amount)>Number(row.total_amount)?"초과 금액":"차액"}</span><strong>{won(String(row.status!=="PENDING"?Math.max(0,Number(amount)||0):Math.abs(Number(row.total_amount)-(Number(amount)||0))))}</strong></div>
 <div className="adm-field"><label htmlFor="receipt-reference">은행 거래 참조번호</label><input id="receipt-reference" className="adm-input" required maxLength={100} value={ref} disabled={busy||completed} onChange={e=>{setRef(e.target.value);setVerified(false);}} placeholder="거래 내역의 식별번호"/><span className="adm-hint">같은 거래를 중복 기록하지 않기 위해 필요합니다.</span></div>
 <div className="adm-field"><label htmlFor="receipt-time">입금 시각 (한국 시간)</label><input id="receipt-time" className="adm-input" required type="datetime-local" step="1" value={time} disabled={busy||completed} onChange={e=>{setTime(e.target.value);setVerified(false);}}/></div>
 <label className="adm-order-confirm-check"><input type="checkbox" checked={verified} disabled={busy||completed} onChange={e=>{setVerified(e.target.checked);}}/><span>실제 입금액을 직접 확인했으며, 이미 처리된 거래가 아님을 확인했습니다.</span></label>
 {!amountMatches&&row.status==="PENDING"&&Number(amount)>0&&<p className="adm-next">{won(String(Math.abs(Number(amount)-Number(row.total_amount))))} {Number(amount)>Number(row.total_amount)?"초과":"부족"} · 발권하지 않고 예외 검토로 기록합니다.</p>}{error&&<p role="alert">{error}</p>}
 <button type="submit" className="adm-btn adm-btn-primary adm-manual-submit" disabled={busy||!verified||completed}>{busy?"입금 확인 중…":completed?"처리 완료":mayIssue?"입금 확인 및 예매 확정":"입금 기록 및 검토"}</button>
 </form>;
}

function RequestIntake({row,intakes,done}:{row:Row;intakes:Intakes|null;done:(m:string)=>void}){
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
 <h3 className="font-semibold">취소·환불 요청 접수</h3>
 <p>고객이 실제로 요청한 내용을 기록합니다. 승인, 송금, 티켓 무효화, 좌석 반환은 아직 실행되지 않습니다.</p>
 {intakes?.items.map(i=><p key={i.id}>{i.kind==="REFUND"?"환불 요청":"취소 요청"} · {date(i.receivedAt)} · 접수 기록</p>)}
 {intakes?.hasMore&&<p>최근 50건만 표시합니다.</p>}
 <form className="flex flex-col gap-2 pt-2" onSubmit={e=>{e.preventDefault();void submit();}}>
 <label>요청 유형<select className="adm-input block w-full" value={kind} disabled={busy} onChange={e=>{setKind(e.target.value==="REFUND"?"REFUND":"CANCELLATION");setVerified(false);}}><option value="CANCELLATION">취소 요청</option><option value="REFUND">환불 요청</option></select></label>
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
 try{const action=r.returnStatus==="NONE"?"claim":"verify";const result=await adminClient().request<{status:string;changed:boolean}>("/admin/manual-transfer/exception-return",{method:"POST",body:{action,orderId,receiptId:r.receiptId,...(action==="verify"?{transactionReference:reference,amountWon:Number(amount),sentAt:new Date((time.length===16?time+":00":time)+"+09:00").toISOString()}:{})}});setSent(true);done(result.status==="COMPLETED"?"예외 입금 반환 증빙 기록 완료 · 기존 주문 및 티켓은 변경하지 않았습니다.":"반환 처리 시작 기록 · 실제 송금 금지");}catch(e){setError(errorText(e)+" 결과가 불확실하면 다시 송금하지 마세요.");}finally{lock.current=false;setBusy(false);}}
 if(r.returnStatus==="COMPLETED")return <p className="font-semibold">미연결 입금 반환 완료 (테스트 기록)</p>;
 if(!r.returnEligible)return <p>주문·입금 연결 또는 주문 종료 상태를 검토해야 합니다. 반환 처리 불가.</p>;
 return <WorkActionDialog title={r.returnStatus==="NONE"?"미연결 입금 반환 처리":"반환 증빙 확인"} busy={busy}><form className="flex flex-col gap-2 pt-2" onSubmit={e=>{e.preventDefault();void act();}}><p>격리 테스트 전용 · 실제 송금 금지. 반환 대상 {won(r.amountWon)}</p>
 {r.returnStatus==="VERIFYING"&&<><label>송금 참조번호<input className="adm-input block w-full" required maxLength={100} value={reference} disabled={busy||sent} onChange={e=>{setReference(e.target.value);setChecked(false);}}/></label><label>송금 금액(원)<input type="number" min="1" step="1" required className="adm-input block w-full" value={amount} disabled={busy||sent} onChange={e=>{setAmount(e.target.value);setChecked(false);}}/></label><label>송금 시각(한국 시간)<input type="datetime-local" step="1" required className="adm-input block w-full" value={time} disabled={busy||sent} onChange={e=>{setTime(e.target.value);setChecked(false);}}/></label></>}
 <label><input type="checkbox" checked={checked} disabled={busy||sent} onChange={e=>setChecked(e.target.checked)}/> 대상 입금과 {r.returnStatus==="NONE"?"반환 처리 시작":"테스트 반환 증빙"}을 확인했습니다.</label><button className="adm-btn" type="submit" disabled={busy||sent||!checked||(r.returnStatus==="VERIFYING"&&Number(amount)!==Number(r.amountWon))}>{busy?"처리 중…":r.returnStatus==="NONE"?"반환 처리 시작":"반환 증빙 기록 완료"}</button>{error&&<p role="alert">{error}</p>}</form></WorkActionDialog>;
}

function CancelUnpaid({orderId,intakes,done}:{orderId:string;intakes:Intake[];done:(m:string)=>void}){
 const [checked,setChecked]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");const lock=useRef(false);
 async function cancel(){if(lock.current||!checked||!intakes[0])return;lock.current=true;setBusy(true);setError("");
 try{const r=await adminClient().request<{status:string;releasedSeats:number;changed:boolean}>("/admin/manual-transfer/cancel",{method:"POST",body:{orderId,intakeId:intakes[0].id,bankChecked:true}});done(r.changed?`미입금 주문 ${r.status==="EXPIRED"?"만료":"취소"} · ${r.releasedSeats}석 반환 완료`:"이미 종료된 주문입니다.");}catch(e){setError(errorText(e));}finally{lock.current=false;setBusy(false);}}
 return <WorkActionDialog title="미입금 주문 취소 (테스트)" busy={busy}><div className="flex flex-col gap-2 pt-2"><p>고객 취소 요청 접수 · {date(intakes[0].receivedAt)}. 은행 내역에 입금이 없는 경우만 처리합니다. 이후 입금은 별도 예외 처리합니다.</p><label><input type="checkbox" checked={checked} disabled={busy} onChange={e=>setChecked(e.target.checked)}/> 고객 요청과 미입금 내역을 확인했습니다.</label><button className="adm-btn" disabled={busy||!checked} type="button" onClick={()=>void cancel()}>{busy?"처리 중…":"미입금 주문 취소 및 좌석 반환"}</button>{error&&<p role="alert">{error}</p>}</div></WorkActionDialog>;
}

function RejectUnfundedReport({orderId,done}:{orderId:string;done:(m:string)=>void}){
 const [checked,setChecked]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");const lock=useRef(false);
 async function reject(){if(lock.current||!checked)return;lock.current=true;setBusy(true);setError("");
 try{const r=await adminClient().request<{changed:boolean;releasedSeats:number}>("/admin/manual-transfer/reject-report",{method:"POST",body:{orderId,bankChecked:true}});done(r.changed?"미입금 확인 · 주문 취소 및 "+r.releasedSeats+"석 반환 완료":"이미 처리된 주문입니다.");}catch(e){setError(errorText(e));}finally{lock.current=false;setBusy(false);}}
 return <WorkActionDialog title="입금 완료 요청 후 실제 미입금 확인 (테스트)" busy={busy}><div className="flex flex-col gap-2 pt-2"><p>보호 시간이 지났지만 입금 완료 요청으로 좌석이 유지된 주문입니다. 입금이 불확실하거나 금액이 다르면 취소하지 말고 입금 예외로 기록하세요.</p><label><input type="checkbox" checked={checked} disabled={busy} onChange={e=>setChecked(e.target.checked)}/> 은행 전체 거래 내역을 대조했고 실제 입금이 없음을 확인했습니다.</label><button className="adm-btn" disabled={busy||!checked} type="button" onClick={()=>void reject()}>{busy?"처리 중…":"미입금 확정 및 주문 취소"}</button>{error&&<p role="alert">{error}</p>}</div></WorkActionDialog>;
}

function CloseMismatch({orderId,done}:{orderId:string;done:(m:string)=>void}){
 const [checked,setChecked]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");const lock=useRef(false);
 async function close(){if(lock.current||!checked)return;lock.current=true;setBusy(true);setError("");
 try{const r=await adminClient().request<{changed:boolean;releasedSeats:number}>("/admin/manual-transfer/close-exception",{method:"POST",body:{orderId,bankChecked:true}});done(r.changed?"예외 주문 종료 · "+r.releasedSeats+"석 반환. 입금 반환 증빙은 별도 처리하세요.":"이미 종료되었습니다.");}catch(e){setError(errorText(e));}finally{lock.current=false;setBusy(false);}}
 return <WorkActionDialog title="금액·시각 불일치 주문 종료 (테스트)" busy={busy}><div className="flex flex-col gap-2 pt-2"><p>입금 내역과 고객 요청을 대조한 뒤 발권하지 않고 종료하는 테스트 절차입니다. 실제 송금은 하지 않습니다. 미연결 입금 반환은 종료 후 별도 증빙으로 처리합니다.</p><label><input type="checkbox" checked={checked} disabled={busy} onChange={e=>setChecked(e.target.checked)}/> 정상 발권 대상이 아님과 반환 대상 거래를 확인했습니다.</label><button type="button" className="adm-btn" disabled={busy||!checked} onClick={()=>void close()}>{busy?"처리 중…":"예외 주문 종료 및 좌석 반환"}</button>{error&&<p role="alert">{error}</p>}</div></WorkActionDialog>;
}
