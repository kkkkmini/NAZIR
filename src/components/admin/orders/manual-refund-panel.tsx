"use client";
import {useEffect,useRef,useState} from "react";
import {adminClient} from "../api/client";
import {Badge,Modal} from "../ui/primitives";
import {useAdminSession} from "../shell/session";
type Seat={id:string;label:string;price:string};
type Refund={id:string;status:string;amountWon:string;seatLabels:string[];claimedAt:string|null;completedAt:string|null;customerCanceled:boolean};
type View={orderStatus:string;seats:Seat[];refunds:Refund[];hasMore:boolean};
const path="/admin/manual-transfer/refunds";
const won=(v:string|number)=>Number(v).toLocaleString("ko-KR")+"원";
const kst=(v:string)=>new Date(v).toLocaleString("ko-KR",{timeZone:"Asia/Seoul"});
const iso=(v:string)=>new Date((v.length===16?v+":00":v)+"+09:00").toISOString();
const err=(e:unknown)=>e instanceof Error?e.message:"요청을 처리하지 못했습니다.";
export function ManualRefundPanel({orderId,onChanged,refreshKey,prepareOpen,setPrepareOpen}:{orderId:string;onChanged:()=>void;refreshKey?:number|null;prepareOpen:boolean;setPrepareOpen:(open:boolean)=>void}){
 const {me}=useAdminSession();
 const [view,setView]=useState<View|null>(null),[revision,setRevision]=useState(0),[error,setError]=useState(""),[notice,setNotice]=useState("");
 useEffect(()=>{if(me.role!=="SUPER_ADMIN")return;const c=new AbortController();const timer=window.setTimeout(async()=>{try{const v=await adminClient().request<View>(path+"?orderId="+encodeURIComponent(orderId),{signal:c.signal});if(!c.signal.aborted){setView(v);setError("");}}catch(e){if(!c.signal.aborted){setView(null);setError(err(e));}}},0);return()=>{clearTimeout(timer);c.abort();};},[orderId,revision,me.role,refreshKey]);
 const done=(message:string)=>{setNotice(message);setRevision(n=>n+1);onChanged();};
 if(me.role!=="SUPER_ADMIN"||(!error&&!notice&&!prepareOpen&&(!view||view.refunds.length===0)))return null;
 return <section className="adm-order-refund-work" aria-label="환불 업무"><div className="adm-order-section-head"><h2>{view?.refunds.some(r=>r.status==="REQUESTED"||r.status==="VERIFYING")?"환불 처리":"환불 기록"}</h2><button className="adm-order-text-action" type="button" onClick={()=>setRevision(n=>n+1)}>새로고침</button></div><div className="adm-order-work-body">
 <p className="muted">격리 테스트 전용 · 실제 송금 금지</p>
 {me.role!=="SUPER_ADMIN"?<p>최고관리자만 처리할 수 있습니다.</p>:<>
 {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}{!view&&!error&&<p>환불 정보를 확인 중입니다.</p>}
 {view&&<>{view.refunds.filter(r=>r.status==="REQUESTED"||r.status==="VERIFYING").map(r=><RefundAction key={r.id+":"+r.status} orderId={orderId} refund={r} done={done}/>)}
 {view.hasMore&&<p>최근 50건 표시 (처리 중 우선).</p>}
 {view.seats.length>0?<Prepare key={view.seats.map(s=>s.id).join(",")} orderId={orderId} seats={view.seats} done={done} open={prepareOpen} setOpen={setPrepareOpen}/>:prepareOpen?<Modal title="환불 요청 등록" onClose={()=>setPrepareOpen(false)} footer={<button type="button" className="adm-btn" onClick={()=>setPrepareOpen(false)}>닫기</button>}><p>현재 새로 환불 요청을 등록할 수 있는 티켓이 없습니다.</p></Modal>:null}{view.refunds.some(r=>r.status!=="REQUESTED"&&r.status!=="VERIFYING")&&<section><h3 className="font-semibold">환불 기록</h3><div className="flex flex-col gap-2 pt-2">{view.refunds.filter(r=>r.status!=="REQUESTED"&&r.status!=="VERIFYING").map(r=><RefundAction key={r.id+":"+r.status} orderId={orderId} refund={r} done={done}/>)}</div></section>}</>}
 </>}
 </div></section>;
}
function Prepare({orderId,seats,done,open,setOpen}:{orderId:string;seats:Seat[];done:(m:string)=>void;open:boolean;setOpen:(open:boolean)=>void}){
 const [ids,setIds]=useState<string[]>([]),[received,setReceived]=useState(""),[channel,setChannel]=useState("EMAIL"),[physical,setPhysical]=useState("NOT_COLLECTED_CONFIRMED"),[checked,setChecked]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const lock=useRef(false),key=useRef<string|null>(null);
 const [registered,setRegistered]=useState(false);
 const total=seats.filter(s=>ids.includes(s.id)).reduce((n,s)=>n+Number(s.price),0);
 function close(){if(lock.current)return;setOpen(false);if(registered){setRegistered(false);done("환불 요청을 등록했습니다. 아직 송금하지 않았습니다.");}}
 const change=()=>{setChecked(false);key.current=null;};
 async function submit(){if(lock.current||!checked||!ids.length)return;lock.current=true;setBusy(true);setError("");
 try{key.current??=crypto.randomUUID();await adminClient().request(path,{method:"POST",idempotencyKey:key.current,body:{action:"prepare",orderId,orderItemIds:ids,intake:{receivedAt:iso(received),channel,physicalStatus:physical,customerVerified:true}}});setRegistered(true);}catch(e){setError(err(e)+" 상태를 새로고침하여 확인해 주세요.");}finally{lock.current=false;setBusy(false);}}
 return <>{open&&(registered?<Modal title="환불 요청을 등록했습니다." description="아직 송금하지 않았습니다. 환불 업무에서 이어서 처리할 수 있습니다." onClose={close} footer={<button type="button" className="adm-btn adm-btn-primary adm-approval-done" onClick={close}>확인</button>}><div className="adm-approval-mark" aria-hidden="true">✓</div><p>{ids.length}매 · {seats.filter(s=>ids.includes(s.id)).map(s=>s.label).join(", ")} · {won(total)}</p></Modal>:<Modal title="환불 요청 등록" description="고객이 요청한 미사용 좌석을 선택하세요. 현재는 테스트 전액 환불 기준입니다." busy={busy} onClose={close} footer={<button type="button" className="adm-btn" disabled={busy} onClick={close}>닫기</button>}><form className="flex flex-col gap-3 pt-3" onSubmit={e=>{e.preventDefault();void submit();}}>
 <fieldset disabled={busy} className="flex flex-col gap-2"><legend className="font-semibold">환불할 좌석</legend>
 <button type="button" className="adm-btn adm-btn-sm self-start" onClick={()=>{setIds(ids.length===seats.length?[]:seats.map(s=>s.id));change();}}>{ids.length===seats.length?"전체 해제":"전체 선택"}</button>
 <div className="adm-refund-seat-options">{seats.map(s=><label key={s.id} data-selected={ids.includes(s.id)}><input type="checkbox" checked={ids.includes(s.id)} onChange={e=>{setIds(old=>e.target.checked?[...old,s.id]:old.filter(id=>id!==s.id));change();}}/> {s.label} · {won(s.price)}</label>)}</div>
 <div className="adm-refund-total"><span>{ids.length}석 선택</span><strong>환불 예정 {won(total)}</strong></div>
 <label>고객 요청 접수 시각(한국 시간)<input className="adm-input block w-full" type="datetime-local" step="1" required value={received} onChange={e=>{setReceived(e.target.value);change();}}/></label>
 <label>접수 채널<select className="adm-input block w-full" value={channel} onChange={e=>{setChannel(e.target.value);change();}}><option value="EMAIL">이메일</option><option value="KAKAO_CHANNEL">카카오 채널</option></select></label>
 <label>종이 티켓 수령 여부<select className="adm-input block w-full" value={physical} onChange={e=>{setPhysical(e.target.value);change();}}><option value="NOT_COLLECTED_CONFIRMED">미수령 확인</option><option value="RECOVERED_AND_INVALIDATED">회수 및 무효 확인</option></select></label>
 <label><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/> 고객 요청과 선택 티켓의 미사용 상태를 확인했습니다.</label>
 </fieldset>{error&&<p role="alert">{error}</p>}
 <button className="adm-btn adm-btn-primary" disabled={busy||!checked||!ids.length} type="submit">{busy?"등록 중…":"환불 요청 등록"}</button>
 </form></Modal>)}</>;
}
function RefundAction({orderId,refund:r,done}:{orderId:string;refund:Refund;done:(m:string)=>void}){
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[reference,setReference]=useState(""),[amount,setAmount]=useState(r.amountWon),[time,setTime]=useState(""),[checked,setChecked]=useState(false),[claimChecked,setClaimChecked]=useState(false),[withdrawChecked,setWithdrawChecked]=useState(false),[sent,setSent]=useState(false);
 const lock=useRef(false);
 const [modal,setModal]=useState<"claim"|"verify"|"withdraw"|"success"|null>(null);
 const [destination,setDestination]=useState<{bank:string;accountNumber:string;accountHolder:string}|null>(null);
 const [copyNotice,setCopyNotice]=useState("");
 async function copyValue(value:string,label:string){try{await navigator.clipboard.writeText(value);setCopyNotice(label+" 복사 완료");}catch{setCopyNotice("복사하지 못했습니다. 값을 직접 선택해 복사해 주세요.");}}
 function close(){if(lock.current)return;setDestination(null);setCopyNotice("");setChecked(false);setClaimChecked(false);setWithdrawChecked(false);setModal(null);if(modal==="success")done("환불 확인을 완료했습니다.");}
 async function revealDestination(){
  if(lock.current)return;
  lock.current=true;setBusy(true);setError("");
  try{setDestination(await adminClient().request(path,{method:"POST",body:{action:"reveal-destination",orderId,refundId:r.id}}));}
  catch(e){setError(err(e));}finally{lock.current=false;setBusy(false);}
 }
 async function act(action:"claim"|"withdraw"|"verify"){if(lock.current||sent||(action==="claim"&&!claimChecked)||(action==="withdraw"&&!withdrawChecked)||(action==="verify"&&!checked))return;lock.current=true;setBusy(true);setError("");
 try{const data=await adminClient().request<{changed:boolean}>(path,{method:"POST",body:{action,orderId,refundId:r.id,...(action==="verify"?{transactionReference:reference,amountWon:Number(amount),sentAt:iso(time)}:{})}});setSent(true);if(action==="verify"){setModal("success");}else{setModal(null);done(action==="claim"?(data.changed?"테스트 환불 처리 시작을 기록했습니다. 실제 송금하지 마세요.":"이미 처리 중입니다. 중복 송금하지 마세요."):action==="withdraw"?"송금 전 요청을 철회했습니다.":"환불 원장 및 티켓·좌석 처리를 완료했습니다.");}}catch(e){setError(err(e)+" 송금을 반복하지 말고 기록을 새로고침해 확인하세요.");}finally{lock.current=false;setBusy(false);}}
 return <article id={"refund-"+r.id} className="adm-refund-action"><div className="adm-refund-action-head"><Badge tone={r.status==="VERIFYING"?"amber":r.status==="COMPLETED"?"green":r.status==="REQUESTED"?"blue":"gray"}>{r.status==="REQUESTED"?"처리 시작 대기":r.status==="VERIFYING"?"송금 증빙 확인 필요":r.status==="COMPLETED"?"환불 완료":r.status==="WITHDRAWN"?"철회":r.status}</Badge><strong>{won(r.amountWon)}</strong></div><p>{r.seatLabels.join(", ")}</p>
 {r.customerCanceled&&<p>고객 취소 · 티켓 무효 처리 완료</p>}
 {r.completedAt&&<p>완료 {kst(r.completedAt)}</p>}
 {r.status==="REQUESTED"&&<div className="flex flex-wrap gap-2"><button type="button" className="adm-btn adm-btn-primary" onClick={()=>{setClaimChecked(false);setError("");setModal("claim");}} disabled={busy||sent}>송금 처리 시작</button>{!r.customerCanceled&&<button type="button" className="adm-work-action" onClick={()=>setModal("withdraw")} disabled={busy||sent}>접수 취소</button>}</div>}
 {r.status==="VERIFYING"&&<button type="button" className="adm-btn adm-btn-primary self-start" onClick={()=>{setChecked(false);setError("");setCopyNotice("");setModal("verify");}} disabled={busy||sent}>환불 처리 계속 →</button>}
 {modal==="claim"&&<Modal title="송금 처리 시작" description="환불 대상과 금액을 확인하세요. 테스트 환경에서는 실제 송금하지 않습니다." busy={busy} onClose={close} footer={<><button type="button" className="adm-btn" disabled={busy} onClick={close}>닫기</button><button type="button" className="adm-btn adm-btn-primary" disabled={busy||sent||!claimChecked} onClick={()=>void act("claim")}>송금 처리 시작</button></>}><div className="adm-receipt-focus"><b>{r.seatLabels.length}매 · {r.seatLabels.join(", ")}</b><strong>{won(r.amountWon)}</strong></div><label><input type="checkbox" checked={claimChecked} disabled={busy} onChange={e=>setClaimChecked(e.target.checked)}/> 요청과 환불액을 확인했습니다.</label>{error&&<p role="alert">{error}</p>}</Modal>}
 {modal==="withdraw"&&<Modal title="접수 취소" description="현재 테스트 정책에서 송금 처리 시작 전 접수만 철회할 수 있습니다." busy={busy} onClose={close} footer={<><button type="button" className="adm-btn" disabled={busy} onClick={close}>닫기</button><button type="button" className="adm-btn" disabled={busy||sent||!withdrawChecked} onClick={()=>void act("withdraw")}>접수 취소</button></>}><label><input type="checkbox" checked={withdrawChecked} disabled={busy} onChange={e=>setWithdrawChecked(e.target.checked)}/> 송금 전 요청 철회를 확인합니다.</label>{error&&<p role="alert">{error}</p>}</Modal>}
 {modal==="verify"&&<Modal title="환불 처리" description="이미 송금했는지 먼저 확인해 주세요. 결과가 불확실하면 다시 송금하지 마세요." busy={busy} onClose={close} footer={<button type="button" className="adm-btn" disabled={busy} onClick={close}>닫기</button>}><div className="adm-receipt-focus"><b>{r.seatLabels.length}매 · {r.seatLabels.join(", ")}</b><strong>{won(r.amountWon)}</strong></div><form className="flex flex-col gap-3" onSubmit={e=>{e.preventDefault();void act("verify");}}>
 <p>격리 테스트 전용 · 실제 송금 금지. 처리 시작 {r.claimedAt?kst(r.claimedAt):"기록 확인 필요"}</p>
 {r.customerCanceled&&(destination?<><dl className="adm-order-ledger adm-refund-destination"><dt>은행</dt><dd>{destination.bank}</dd><dt>예금주</dt><dd>{destination.accountHolder}</dd><dt>계좌번호</dt><dd><span>{destination.accountNumber}</span> <button type="button" className="adm-order-text-action" onClick={()=>void copyValue(destination.accountNumber,"계좌번호")}>복사</button></dd><dt>송금 금액</dt><dd><strong>{won(r.amountWon)}</strong> <button type="button" className="adm-order-text-action" onClick={()=>void copyValue(r.amountWon,"송금 금액")}>복사</button></dd></dl>{copyNotice&&<p role="status" className="muted">{copyNotice}</p>}</>:
 <button type="button" className="adm-btn self-start" disabled={busy||sent} onClick={()=>void revealDestination()}>환불 계좌 확인 (인증 앱 필요)</button>)}
 <label>송금 참조번호<input required maxLength={100} className="adm-input block w-full" value={reference} disabled={busy||sent} onChange={e=>{setReference(e.target.value);setChecked(false);}}/></label>
 <label>송금 금액(원)<input required type="number" min="1" step="1" className="adm-input block w-full" value={amount} disabled={busy||sent} onChange={e=>{setAmount(e.target.value);setChecked(false);}}/></label>
 <label>송금 시각(한국 시간)<input required type="datetime-local" step="1" className="adm-input block w-full" value={time} disabled={busy||sent} onChange={e=>{setTime(e.target.value);setChecked(false);}}/></label>
 <label className="adm-order-confirm-check"><input type="checkbox" checked={checked} disabled={busy||sent} onChange={e=>setChecked(e.target.checked)}/><span>환불 계좌와 금액을 직접 확인하고 송금을 완료했습니다. (격리 테스트에서는 가상 거래)</span></label>
 {error&&<p role="alert">{error}</p>}<button type="submit" className="adm-btn adm-btn-primary" disabled={busy||sent||!checked||Number(amount)!==Number(r.amountWon)}>환불 완료</button></form></Modal>}
 {modal==="success"&&<Modal title="환불이 완료되었습니다." description="테스트 환불 원장과 티켓 상태가 갱신되었습니다." onClose={close} footer={<button type="button" className="adm-btn adm-btn-primary adm-approval-done" onClick={close}>확인</button>}><div className="adm-approval-mark" aria-hidden="true">✓</div><div className="adm-receipt-focus"><b>{r.seatLabels.length}매 · {r.seatLabels.join(", ")}</b><strong>{won(r.amountWon)}</strong></div><p>{r.customerCanceled?"고객 취소 시 티켓과 좌석 처리가 완료되었습니다.":"관리자 등록 환불의 반환 좌석은 재판매 전 확인이 필요합니다."}</p></Modal>}
 {error&&<p role="alert">{error}</p>}</article>;
}
