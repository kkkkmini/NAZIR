"use client";
import {useEffect,useRef,useState} from "react";
import {adminClient} from "../api/client";
type Row={id:string;order_number:string;total_amount:string;customerName:string|null;customerPhone:string|null;depositSenderName:string|null;deposit_due_at:string;hold_expires_at:string;deposit_reported_at:string|null;server_now:string;seat_count:number;starts_at:string;phase:string};
type Result={kind:string;reason?:string};
const PHASE:Record<string,string>={REPORTED:"입금 신고",DEPOSIT_OPEN:"입금 가능",REPORT_ONLY:"추가 보호",RELEASE_DUE:"반환 대상"};
const won=(v:string)=>Number(v).toLocaleString("ko-KR")+"원";
const date=(v:string)=>new Date(v).toLocaleString("ko-KR",{timeZone:"Asia/Seoul"});
const errorText=(e:unknown)=>e instanceof Error?e.message:"요청을 처리하지 못했습니다.";
export function DepositQueue(){
 const [rows,setRows]=useState<Row[]>([]),[more,setMore]=useState(false),[page,setPage]=useState(0),[error,setError]=useState(""),[selected,setSelected]=useState<Row|null>(null),[notice,setNotice]=useState("");
 const loading=useRef(false);
 useEffect(()=>{let alive=true;async function load(){if(loading.current)return;loading.current=true;try{const q=await adminClient().request<{items:Row[];hasMore:boolean}>("/admin/manual-transfer/queue?limit=50&offset="+page*50);if(alive){setRows(q.items);setMore(q.hasMore);setError("");}}catch(e){if(alive){setRows([]);setSelected(null);setError(errorText(e));}}finally{loading.current=false;}}
 const first=window.setTimeout(()=>void load(),0);const t=window.setInterval(()=>{if(document.visibilityState==="visible")void load();},5000);const onVisible=()=>{if(document.visibilityState==="visible")void load();};document.addEventListener("visibilitychange",onVisible);return()=>{alive=false;clearTimeout(first);clearInterval(t);document.removeEventListener("visibilitychange",onVisible);};},[page]);
 return <div className="flex flex-col gap-4"><h1 className="text-2xl font-bold">입금 관리</h1><p>테스트 전용 · 5초 자동 갱신 · 실제 송금 금지</p>{error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
 {rows.length===0&&!error&&<p>현재 확인 대기 주문이 없습니다.</p>}
 {rows.map(r=><article key={r.id} className="rounded border p-4"><div className="flex flex-wrap items-center justify-between gap-2"><strong>{r.customerName??"이름 없음"} · {won(r.total_amount)}</strong><span>{PHASE[r.phase]??r.phase}</span></div><p>{r.order_number} · {r.seat_count}석 · {date(r.starts_at)}</p><p>입금자 {r.depositSenderName??"미확인"} · {r.customerPhone??"연락처 없음"}</p><p>입금 기한 {date(r.deposit_due_at)} · {r.deposit_reported_at?"신고 "+date(r.deposit_reported_at):"보호 종료 "+date(r.hold_expires_at)}</p><button className="adm-btn adm-btn-sm" disabled={selected!==null} onClick={()=>{setNotice("");setSelected(r);}}>입금 확인</button></article>)}
 <div className="flex gap-3"><button className="adm-btn" disabled={page===0||selected!==null} onClick={()=>setPage(p=>p-1)}>이전</button><span>{page+1} 페이지</span><button className="adm-btn" disabled={!more||selected!==null} onClick={()=>setPage(p=>p+1)}>다음</button></div>
 {selected&&<Approval key={selected.id} order={selected} close={()=>setSelected(null)} done={m=>{setNotice(m);setSelected(null);}}/>}</div>;
}
function Approval({order,close,done}:{order:Row;close:()=>void;done:(m:string)=>void}){
 const [ref,setRef]=useState(""),[amount,setAmount]=useState(""),[time,setTime]=useState(""),[verified,setVerified]=useState(false),[busy,setBusy]=useState(false),[receipt,setReceipt]=useState<string|null>(null),[error,setError]=useState("");
 const inFlight=useRef(false);
 async function record(){if(inFlight.current||!verified)return;inFlight.current=true;setBusy(true);setError("");try{
 // Explicit KST input: never use browser-local timezone or auto-fill actual evidence.
 const receivedAt=time.length===16?time+":00+09:00":time+"+09:00";
 const r=await adminClient().request<{receiptId:string}>("/admin/manual-transfer/record",{method:"POST",body:{amountWon:Number(amount),receivedAt,transactionReference:ref}});setReceipt(r.receiptId);
 }catch(e){setError(errorText(e));}finally{setBusy(false);inFlight.current=false;}}
 async function approve(){if(!receipt||inFlight.current)return;inFlight.current=true;setBusy(true);setError("");try{
 const r=await adminClient().request<Result>("/admin/manual-transfer/approve",{method:"POST",body:{orderId:order.id,receiptId:receipt}});
 if(r.kind==="sold"||r.kind==="already_applied")done("예매 확정 및 발권을 확인했습니다.");
 else setError("예외 입금: "+(r.reason??"검토 필요")+". 자동 발권하지 않았습니다.");
 }catch(e){setError(errorText(e)+" 상태를 다시 확인한 뒤 동일 기록으로 재시도하세요.");}finally{setBusy(false);inFlight.current=false;}}
 return <section className="rounded border p-4 flex flex-col gap-3" aria-label="입금 확인"><h2 className="font-bold">{order.order_number} 입금 확인</h2><p>예상 금액 {won(order.total_amount)} / 입금자 {order.depositSenderName??"미확인"}</p><p>아래는 격리 환경 검수용입니다. 실제 은행 거래 참조를 대신하는 임의 참조는 운영에서 금지됩니다.</p>
 <form className="flex flex-col gap-3" onSubmit={e=>{e.preventDefault();void record();}}>
 <label>거래 참조번호<input className="block w-full border rounded p-2" required maxLength={100} value={ref} disabled={busy||!!receipt} onChange={e=>setRef(e.target.value)}/></label>
 <label>실제 확인 금액(원)<input className="block w-full border rounded p-2" required type="number" min="1" step="1" value={amount} disabled={busy||!!receipt} onChange={e=>setAmount(e.target.value)}/></label>
 <label>실제 입금 시각(한국 시간)<input className="block w-full border rounded p-2" required type="datetime-local" step="1" value={time} disabled={busy||!!receipt} onChange={e=>setTime(e.target.value)}/></label>
 <label><input type="checkbox" checked={verified} disabled={busy||!!receipt} onChange={e=>setVerified(e.target.checked)}/> 거래내역에서 금액·시간·참조를 확인했습니다(테스트에서는 가상 증빙).</label>
 {!receipt&&<button className="adm-btn" disabled={busy||!verified}>입금 기록 등록</button>}</form>
 {receipt&&<><p>입금 기록 등록 완료. 예매 확정은 아직 아닙니다.</p><button className="adm-btn" disabled={busy} onClick={()=>void approve()}>이 주문에 입금 승인 및 발권</button></>}
 {error&&<p role="alert">{error}</p>}<button className="adm-btn" disabled={busy} onClick={close}>닫기</button></section>;
}
