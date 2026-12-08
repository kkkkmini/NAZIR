"use client";
import {useState,useEffect,useRef} from "react";
import {adminClient} from "../api/client";
import {useAdminSession} from "../shell/session";
type Row={id:string;status:string;order_number:string;total_amount:string;customerName:string|null;customerPhone:string|null;depositSenderName:string|null;deposit_due_at:string;hold_expires_at:string;deposit_reported_at:string|null;server_now:string;phase:string};
type Result={kind:"sold"|"already_applied"|"exception";reason?:string;receiptId?:string};
const PHASE:Record<string,string>={REPORTED:"입금 신고 접수 · 실제 입금 확인 필요",DEPOSIT_OPEN:"입금 대기",REPORT_ONLY:"입금 시간 종료 · 신고만 가능",RELEASE_DUE:"좌석 반환 대상",CLOSED:"처리 종료"};
const REASON:Record<string,string>={LATE:"입금 기한 경과",EARLY:"주문 생성 이전 입금",UNDERPAID:"입금 금액 부족",OVERPAID:"입금 금액 초과",SEATS_RELEASED:"좌석 보호 종료 또는 발권 불가",ALREADY_PAID:"이미 결제된 주문",RECEIPT_ALLOCATED:"다른 주문에 연결된 거래",ACCOUNT_MISMATCH:"수납 계좌 불일치",FUTURE:"미래 입금 시각"};
const won=(v:string)=>Number(v).toLocaleString("ko-KR")+"원";
const date=(v:string)=>new Date(v).toLocaleString("ko-KR",{timeZone:"Asia/Seoul"});
const errorText=(e:unknown)=>e instanceof Error?e.message:"요청을 처리하지 못했습니다.";
export function ManualTransferPanel({orderId,onChanged}:{orderId:string;onChanged:()=>void}){
 const {me}=useAdminSession();
 const [row,setRow]=useState<Row|null>(null),[error,setError]=useState(""),[refresh,setRefresh]=useState(0),[notice,setNotice]=useState("");
 useEffect(()=>{const c=new AbortController();const first=window.setTimeout(async()=>{try{const r=await adminClient().request<{items:Row[]}>("/admin/manual-transfer/queue?orderId="+encodeURIComponent(orderId),{signal:c.signal});if(!c.signal.aborted){setRow(r.items[0]??null);setError("");}}catch(e){if(!c.signal.aborted){setRow(null);setError(errorText(e));}}},0);return()=>{c.abort();clearTimeout(first);};},[orderId,refresh]);
 if(me.role!=="SUPER_ADMIN")return <p className="adm-next">입금 확인은 현재 테스트 최고관리자만 가능합니다.</p>;
 return <section className="adm-panel" aria-label="입금 확인"><div className="adm-panel-head"><h2>입금 확인</h2><span className="adm-spacer"/><button type="button" className="adm-btn adm-btn-sm" onClick={()=>setRefresh(n=>n+1)}>상태 확인</button></div><div className="adm-panel-body flex flex-col gap-3">
 {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
 {!row&&!error&&<p>계좌이체 주문 정보를 확인 중입니다.</p>}
 {row&&<><strong>{row.status==="PAID"?"입금 확인 및 발권 완료":PHASE[row.phase]??row.status}</strong><dl className="adm-dl"><dt>예매자</dt><dd>{row.customerName??"—"} · {row.customerPhone??"—"}</dd><dt>입금자명</dt><dd>{row.depositSenderName??"—"}</dd><dt>입금 예정 금액</dt><dd>{won(row.total_amount)}</dd><dt>입금 기한</dt><dd>{date(row.deposit_due_at)}</dd><dt>입금 신고</dt><dd>{row.deposit_reported_at?date(row.deposit_reported_at):"신고 없음"}</dd></dl>
 {row.status==="PENDING"&&<ConfirmReceipt key={row.id} row={row} done={m=>{setNotice(m);setRefresh(n=>n+1);onChanged();}}/>}
 {row.status!=="PENDING"&&row.status!=="PAID"&&<p>이 주문의 좌석 보호가 종료되었습니다. 늦은 입금은 자동 발권하지 않습니다. 예외 처리 기능은 개발 중입니다.</p>}</>}
 </div></section>;
}
function ConfirmReceipt({row,done}:{row:Row;done:(m:string)=>void}){
 const [ref,setRef]=useState(""),[amount,setAmount]=useState(row.total_amount),[time,setTime]=useState(""),[verified,setVerified]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const inFlight=useRef(false);
 const [completed,setCompleted]=useState(false);
 async function confirm(){
 if(inFlight.current||!verified||completed)return;inFlight.current=true;setBusy(true);setError("");
 try{
 const receivedAt=time.length===16?time+":00+09:00":time+"+09:00";
 const r=await adminClient().request<Result>("/admin/manual-transfer/confirm",{method:"POST",body:{orderId:row.id,amountWon:Number(amount),receivedAt,transactionReference:ref}});
 if(r.kind==="sold"||r.kind==="already_applied"){setCompleted(true);done("입금 확인 및 예매 확정이 완료되었습니다.");}
 else if(r.kind==="exception"){setVerified(false);setError((REASON[r.reason??""]??"검토 필요")+" · 입금 기록은 보존했으며 자동 발권하지 않았습니다.");}
 else throw Error("처리 결과를 확인하지 못했습니다.");
 }catch(e){setError(errorText(e)+" 같은 거래 정보로 다시 확인할 수 있습니다.");}finally{setBusy(false);inFlight.current=false;}}
 return <form className="flex flex-col gap-3" onSubmit={e=>{e.preventDefault();void confirm();}}>
 <p>은행 거래 내역에서 입금자명·금액·시각을 대조한 후 확인해 주세요. 테스트 환경에서는 가상 증빙만 입력합니다.</p>
 <label>거래 참조번호<input className="adm-input block w-full" required maxLength={100} value={ref} disabled={busy||completed} onChange={e=>{setRef(e.target.value);setVerified(false);}}/></label>
 <label>실제 입금 금액(원)<input className="adm-input block w-full" required type="number" min="1" step="1" value={amount} disabled={busy||completed} onChange={e=>{setAmount(e.target.value);setVerified(false);}}/></label>
 <label>실제 입금 시각(한국 시간)<input className="adm-input block w-full" required type="datetime-local" step="1" value={time} disabled={busy||completed} onChange={e=>{setTime(e.target.value);setVerified(false);}}/></label>
 <label><input type="checkbox" checked={verified} disabled={busy||completed} onChange={e=>setVerified(e.target.checked)}/> 실제 거래 정보와 일치하는지 확인했습니다(테스트에서는 가상 증빙).</label>
 {error&&<p role="alert">{error}</p>}
 <button type="submit" className="adm-btn adm-btn-primary" disabled={busy||!verified||completed}>{busy?"입금 확인 중…":completed?"처리 완료":"입금 확인 및 예매 확정"}</button>
 </form>;
}
