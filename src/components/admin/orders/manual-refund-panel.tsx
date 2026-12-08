"use client";
import {useEffect,useRef,useState} from "react";
import {adminClient} from "../api/client";
import {Badge} from "../ui/primitives";
import {useAdminSession} from "../shell/session";
type Seat={id:string;label:string;price:string};
type Refund={id:string;status:string;amountWon:string;seatLabels:string[];claimedAt:string|null;completedAt:string|null};
type View={orderStatus:string;seats:Seat[];refunds:Refund[];hasMore:boolean};
const path="/admin/manual-transfer/refunds";
const won=(v:string|number)=>Number(v).toLocaleString("ko-KR")+"원";
const kst=(v:string)=>new Date(v).toLocaleString("ko-KR",{timeZone:"Asia/Seoul"});
const iso=(v:string)=>new Date((v.length===16?v+":00":v)+"+09:00").toISOString();
const err=(e:unknown)=>e instanceof Error?e.message:"요청을 처리하지 못했습니다.";
export function ManualRefundPanel({orderId,onChanged,refreshKey}:{orderId:string;onChanged:()=>void;refreshKey?:number|null}){
 const {me}=useAdminSession();
 const [view,setView]=useState<View|null>(null),[revision,setRevision]=useState(0),[error,setError]=useState(""),[notice,setNotice]=useState("");
 useEffect(()=>{if(me.role!=="SUPER_ADMIN")return;const c=new AbortController();const timer=window.setTimeout(async()=>{try{const v=await adminClient().request<View>(path+"?orderId="+encodeURIComponent(orderId),{signal:c.signal});if(!c.signal.aborted){setView(v);setError("");}}catch(e){if(!c.signal.aborted){setView(null);setError(err(e));}}},0);return()=>{clearTimeout(timer);c.abort();};},[orderId,revision,me.role,refreshKey]);
 const done=(message:string)=>{setNotice(message);setRevision(n=>n+1);onChanged();};
 return <section className="adm-panel" aria-label="수동 환불"><div className="adm-panel-head"><h2>환불 처리</h2><span className="adm-spacer"/><button className="adm-btn adm-btn-sm" type="button" onClick={()=>setRevision(n=>n+1)}>새로고침</button></div><div className="adm-panel-body flex flex-col gap-3">
 <p>격리 테스트 전용 · 실제 송금 금지. 기존 테스트 전액 환불 기준이며 반환 좌석은 재판매 전 확인이 필요합니다.</p>
 {me.role!=="SUPER_ADMIN"?<p>최고관리자만 처리할 수 있습니다.</p>:<>
 {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}{!view&&!error&&<p>환불 정보를 확인 중입니다.</p>}
 {view&&<><div className="adm-refund-steps"><span>1. 요청 등록</span><span>2. 처리 시작</span><span>3. 증빙 확인</span></div>{view.refunds.filter(r=>r.status==="REQUESTED"||r.status==="VERIFYING").map(r=><RefundAction key={r.id+":"+r.status} orderId={orderId} refund={r} done={done}/>)}
 {view.hasMore&&<p>최근 50건 표시 (처리 중 우선).</p>}
 {view.seats.length>0?<Prepare key={view.seats.map(s=>s.id).join(",")} orderId={orderId} seats={view.seats} done={done}/>:<p>현재 새로 환불 요청을 등록할 수 있는 티켓이 없습니다.</p>}{view.refunds.some(r=>r.status!=="REQUESTED"&&r.status!=="VERIFYING")&&<details><summary>종료된 환불 기록 ({view.refunds.filter(r=>r.status!=="REQUESTED"&&r.status!=="VERIFYING").length}건)</summary><div className="flex flex-col gap-2 pt-2">{view.refunds.filter(r=>r.status!=="REQUESTED"&&r.status!=="VERIFYING").map(r=><RefundAction key={r.id+":"+r.status} orderId={orderId} refund={r} done={done}/>)}</div></details>}</>}
 </>}
 </div></section>;
}
function Prepare({orderId,seats,done}:{orderId:string;seats:Seat[];done:(m:string)=>void}){
 const [ids,setIds]=useState<string[]>([]),[received,setReceived]=useState(""),[channel,setChannel]=useState("EMAIL"),[physical,setPhysical]=useState("NOT_COLLECTED_CONFIRMED"),[checked,setChecked]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const lock=useRef(false),key=useRef<string|null>(null);
 const change=()=>{setChecked(false);key.current=null;};
 async function submit(){if(lock.current||!checked||!ids.length)return;lock.current=true;setBusy(true);setError("");
 try{key.current??=crypto.randomUUID();await adminClient().request(path,{method:"POST",idempotencyKey:key.current,body:{action:"prepare",orderId,orderItemIds:ids,intake:{receivedAt:iso(received),channel,physicalStatus:physical,customerVerified:true}}});setIds([]);setChecked(false);key.current=null;done("환불 요청을 등록했습니다. 아직 송금하지 않았습니다.");}catch(e){setError(err(e)+" 상태를 새로고침하여 확인해 주세요.");}finally{lock.current=false;setBusy(false);}}
 return <details><summary className="font-semibold">좌석 환불 요청 등록</summary><form className="flex flex-col gap-3 pt-3" onSubmit={e=>{e.preventDefault();void submit();}}>
 <fieldset disabled={busy} className="flex flex-col gap-2"><legend className="font-semibold">환불할 좌석</legend>
 <button type="button" className="adm-btn adm-btn-sm self-start" onClick={()=>{setIds(ids.length===seats.length?[]:seats.map(s=>s.id));change();}}>{ids.length===seats.length?"전체 해제":"전체 선택"}</button>
 <div className="adm-refund-seat-options">{seats.map(s=><label key={s.id} data-selected={ids.includes(s.id)}><input type="checkbox" checked={ids.includes(s.id)} onChange={e=>{setIds(old=>e.target.checked?[...old,s.id]:old.filter(id=>id!==s.id));change();}}/> {s.label} · {won(s.price)}</label>)}</div>
 <div className="adm-refund-total"><span>{ids.length}석 선택</span><strong>환불 예정 {won(seats.filter(s=>ids.includes(s.id)).reduce((n,s)=>n+Number(s.price),0))}</strong></div>
 <label>고객 요청 접수 시각(한국 시간)<input className="adm-input block w-full" type="datetime-local" step="1" required value={received} onChange={e=>{setReceived(e.target.value);change();}}/></label>
 <label>접수 채널<select className="adm-input block w-full" value={channel} onChange={e=>{setChannel(e.target.value);change();}}><option value="EMAIL">이메일</option><option value="KAKAO_CHANNEL">카카오 채널</option></select></label>
 <label>실물 티켓 상태<select className="adm-input block w-full" value={physical} onChange={e=>{setPhysical(e.target.value);change();}}><option value="NOT_COLLECTED_CONFIRMED">미수령 확인</option><option value="RECOVERED_AND_INVALIDATED">회수 및 무효 확인</option></select></label>
 <label><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/> 고객 요청과 선택 티켓의 미사용 상태를 확인했습니다.</label>
 </fieldset>{error&&<p role="alert">{error}</p>}
 <button className="adm-btn adm-btn-primary" disabled={busy||!checked||!ids.length} type="submit">{busy?"등록 중…":"환불 요청 등록"}</button>
 </form></details>;
}
function RefundAction({orderId,refund:r,done}:{orderId:string;refund:Refund;done:(m:string)=>void}){
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[reference,setReference]=useState(""),[amount,setAmount]=useState(""),[time,setTime]=useState(""),[checked,setChecked]=useState(false),[claimChecked,setClaimChecked]=useState(false),[withdrawChecked,setWithdrawChecked]=useState(false),[sent,setSent]=useState(false);
 const lock=useRef(false);
 async function act(action:"claim"|"withdraw"|"verify"){if(lock.current||sent||(action==="claim"&&!claimChecked)||(action==="withdraw"&&!withdrawChecked)||(action==="verify"&&!checked))return;lock.current=true;setBusy(true);setError("");
 try{const data=await adminClient().request<{changed:boolean}>(path,{method:"POST",body:{action,orderId,refundId:r.id,...(action==="verify"?{transactionReference:reference,amountWon:Number(amount),sentAt:iso(time)}:{})}});setSent(true);done(action==="claim"?(data.changed?"테스트 환불 처리 시작을 기록했습니다. 실제 송금하지 마세요.":"이미 처리 중입니다. 중복 송금하지 마세요."):action==="withdraw"?"송금 전 요청을 철회했습니다.":"환불 원장 및 티켓·좌석 처리를 완료했습니다.");}catch(e){setError(err(e)+" 송금을 반복하지 말고 기록을 새로고침해 확인하세요.");}finally{lock.current=false;setBusy(false);}}
 return <article id={"refund-"+r.id} className="adm-refund-action"><div className="adm-refund-action-head"><Badge tone={r.status==="VERIFYING"?"amber":r.status==="COMPLETED"?"green":r.status==="REQUESTED"?"blue":"gray"}>{r.status==="REQUESTED"?"처리 시작 대기":r.status==="VERIFYING"?"송금 증빙 확인 필요":r.status==="COMPLETED"?"환불 완료":r.status==="WITHDRAWN"?"철회":r.status}</Badge><strong>{won(r.amountWon)}</strong></div><p>{r.seatLabels.join(", ")}</p>
 {r.completedAt&&<p>완료 {kst(r.completedAt)} · 티켓 무효화 및 좌석 확인 대기</p>}
 {r.status==="REQUESTED"&&<><label><input type="checkbox" checked={claimChecked} disabled={busy||sent} onChange={e=>setClaimChecked(e.target.checked)}/> 요청·환불액을 확인하고 테스트 처리를 시작합니다.</label><button type="button" className="adm-btn adm-btn-primary" disabled={busy||sent||!claimChecked} onClick={()=>void act("claim")}>환불 처리 시작</button><details><summary>환불 요청 철회</summary><label><input type="checkbox" checked={withdrawChecked} disabled={busy||sent} onChange={e=>setWithdrawChecked(e.target.checked)}/> 송금 전 요청 철회를 확인합니다.</label><button type="button" className="adm-btn" disabled={busy||sent||!withdrawChecked} onClick={()=>void act("withdraw")}>요청 철회</button></details></>}
 {r.status==="VERIFYING"&&<form className="flex flex-col gap-2" onSubmit={e=>{e.preventDefault();void act("verify");}}>
 <p>처리 시작 {r.claimedAt?kst(r.claimedAt):"기록 확인 필요"} · 실제 송금 금지. 테스트 증빙을 확인하세요. 결과가 불확실하면 다시 송금하지 마세요.</p>
 <label>송금 참조번호<input required maxLength={100} className="adm-input block w-full" value={reference} disabled={busy||sent} onChange={e=>{setReference(e.target.value);setChecked(false);}}/></label>
 <label>송금 금액(원)<input required type="number" min="1" step="1" className="adm-input block w-full" value={amount} disabled={busy||sent} onChange={e=>{setAmount(e.target.value);setChecked(false);}}/></label>
 <label>송금 시각(한국 시간)<input required type="datetime-local" step="1" className="adm-input block w-full" value={time} disabled={busy||sent} onChange={e=>{setTime(e.target.value);setChecked(false);}}/></label>
 <label><input type="checkbox" checked={checked} disabled={busy||sent} onChange={e=>setChecked(e.target.checked)}/> 테스트 증빙과 대상 주문·금액을 대조했습니다.</label>
 <button type="submit" className="adm-btn adm-btn-primary" disabled={busy||sent||!checked||Number(amount)!==Number(r.amountWon)}>환불 증빙 확인 및 완료</button></form>}
 {error&&<p role="alert">{error}</p>}</article>;
}
