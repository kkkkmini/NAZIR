"use client";
import {useEffect,useRef,useState} from "react";
import {adminClient} from "../api/client";
import {reasonError} from "../model/format";
import {Badge,Modal,RefreshButton} from "../ui/primitives";
import {useAdminSession} from "../shell/session";
import {useAdminRouter} from "../ui/link";
import {canCopyRefundDetails,copyRefundText} from "./refund-copy";
type Seat={id:string;label:string;price:string};
type Refund={id:string;status:string;amountWon:string;originalAmountWon?:string;feeWon?:string;seatLabels:string[];claimedAt:string|null;completedAt:string|null;customerCanceled:boolean;seatsReleased:boolean;hasDestination:boolean};
type View={orderStatus:string;seats:Seat[];refunds:Refund[];hasMore:boolean};
const path="/admin/manual-transfer/refunds";
const won=(v:string|number)=>Number(v).toLocaleString("ko-KR")+"원";
const kst=(v:string)=>new Date(v).toLocaleString("ko-KR",{timeZone:"Asia/Seoul"});
const iso=(v:string)=>new Date((v.length===16?v+":00":v)+"+09:00").toISOString();
const err=(e:unknown)=>e instanceof Error?e.message:"요청을 처리하지 못했습니다.";
export function ManualRefundPanel({orderId,onChanged,refreshKey,prepareOpen,setPrepareOpen,customer,sessionLabel,compact=false,onOpenChange}:{orderId:string;onChanged:()=>void;refreshKey?:number|null;prepareOpen:boolean;setPrepareOpen:(open:boolean)=>void;customer?:string|null;sessionLabel?:string;compact?:boolean;onOpenChange?:(open:boolean)=>void}){
 const {me}=useAdminSession();
 const [view,setView]=useState<View|null>(null),[revision,setRevision]=useState(0),[error,setError]=useState(""),[selected,setSelected]=useState<Refund|null>(null),[notice,setNotice]=useState("");
 const [queueOpen,setQueueOpen]=useState(false);
 const enabled=me.role==="SUPER_ADMIN"&&(!compact||queueOpen);
 useEffect(()=>{if(!enabled)return;const c=new AbortController();const timer=window.setTimeout(async()=>{try{const v=await adminClient().request<View>(path+"?orderId="+encodeURIComponent(orderId),{signal:c.signal});if(!c.signal.aborted){setView(v);setError("");if(compact){const pending=v.refunds.filter(r=>r.status==="REQUESTED"||r.status==="VERIFYING");if(pending.length===1&&pending[0].seatsReleased&&(pending[0].hasDestination||pending[0].status==="REQUESTED"))setSelected(pending[0]);}}}catch(e){if(!c.signal.aborted){setView(null);setError(err(e));}}},0);return()=>{clearTimeout(timer);c.abort();};},[orderId,revision,enabled,refreshKey,compact]);
 const active=view?.refunds.filter(r=>r.status==="REQUESTED"||r.status==="VERIFYING")??[];
 const done=(message:string)=>{setNotice(message);setRevision(n=>n+1);onChanged();};
 const closeQueue=()=>{setQueueOpen(false);setSelected(null);onOpenChange?.(false);};
 const select=(r:Refund)=>{setSelected(r);onOpenChange?.(true);};
 if(me.role!=="SUPER_ADMIN")return null;
 const modal=selected&&<RefundPayoutDialog key={selected.id} orderId={orderId} refund={selected} customer={customer} sessionLabel={sessionLabel} onClose={()=>{setSelected(null);if(!compact)onOpenChange?.(false);}} onDone={()=>{setSelected(null);if(compact)closeQueue();else onOpenChange?.(false);done("환불 상태를 갱신했습니다.");}}/>;
 if(compact)return <><button type="button" className="adm-work-action" onClick={()=>{setView(null);setError("");setQueueOpen(true);onOpenChange?.(true);}}>환불 처리 →</button>{queueOpen&&!selected&&<Modal title="환불 업무" description="처리할 환불을 선택해 주세요." onClose={closeQueue} footer={<button type="button" className="adm-btn" onClick={closeQueue}>닫기</button>}>{error?<p role="alert">{error}</p>:!view?<p role="status">환불 정보를 불러오는 중…</p>:active.length===0?<p>처리할 환불이 없습니다.</p>:<div className="adm-refund-tasks">{active.map(r=><RefundTask key={r.id} orderId={orderId} refund={r} onSelect={()=>select(r)} done={done}/>)}</div>}</Modal>}{modal}</>;
 if(!active.length&&!prepareOpen&&!error&&!selected)return null;
 return <>{(active.length>0||error)&&<section className="adm-refund-task-panel" aria-label="환불 처리 필요"><div className="adm-order-section-head"><h2>환불 처리 필요 <small>{active.length}건</small></h2><RefreshButton onClick={()=>setRevision(n=>n+1)}/></div>{error&&<p role="alert">{error}</p>}{notice&&active.length>0&&<p className="adm-hint" role="status">{notice}</p>}<div className="adm-refund-tasks">{active.map(r=><RefundTask key={r.id} orderId={orderId} refund={r} onSelect={()=>select(r)} done={done}/>)}</div></section>}
 {prepareOpen&&(view?.seats.length?<Prepare key={view.seats.map(s=>s.id).join(",")} orderId={orderId} seats={view.seats} done={done} open={prepareOpen} setOpen={setPrepareOpen}/>:<Modal title="예매 취소" onClose={()=>setPrepareOpen(false)} footer={<button type="button" className="adm-btn" onClick={()=>setPrepareOpen(false)}>닫기</button>}><p>{view?"현재 취소할 수 있는 티켓이 없습니다.":"취소 가능 좌석을 확인 중입니다."}</p></Modal>)}{modal}</>;
}
function RefundTask({orderId,refund:r,onSelect,done}:{orderId:string;refund:Refund;onSelect:()=>void;done:(m:string)=>void}){
 if(!r.seatsReleased||(!r.hasDestination&&r.status==="VERIFYING"))return <RefundAction orderId={orderId} refund={r} done={done}/>;
 return <article className="adm-refund-task"><div><Badge tone={r.status==="VERIFYING"?"amber":"gray"}>{r.status==="VERIFYING"?"송금 처리 중":!r.hasDestination?"환불 계좌 등록 필요":"환불 대기"}</Badge><strong>{won(r.amountWon)}</strong><span>{r.seatLabels.join(", ")} · {r.seatLabels.length}매</span><small>티켓 취소 완료 · {r.customerCanceled?"고객 신청":"관리자 취소"}</small></div><button type="button" className="adm-btn adm-btn-primary" onClick={onSelect}>{!r.hasDestination?"계좌 등록":r.status==="VERIFYING"?"송금 확인":"환불 처리"} →</button></article>;
}
type Destination={bank:string;accountNumber:string;accountHolder:string};
export function RefundPayoutDialog({orderId,refund:r,customer,sessionLabel,onClose,onDone,demoRequest}:{orderId:string;refund:Refund;customer?:string|null;sessionLabel?:string;onClose:()=>void;onDone:()=>void;demoRequest?:(action:string,draft?:Destination)=>Promise<Destination|{status?:string;changed?:boolean}>}){
 const router=useAdminRouter();
 const [stage,setStage]=useState<"ready"|"sending"|"success">(r.status==="VERIFYING"?"sending":"ready"),[destination,setDestination]=useState<Destination|null>(null),[hasDestination,setHasDestination]=useState(r.hasDestination),[draft,setDraft]=useState<Destination>({bank:"",accountNumber:"",accountHolder:""}),[busy,setBusy]=useState(false),[checked,setChecked]=useState(false),[error,setError]=useState(""),[copied,setCopied]=useState(""),[newClaim,setNewClaim]=useState(false);
 const lock=useRef(false);
 const [reload,setReload]=useState(0);
 useEffect(()=>{if(!hasDestination||stage==="success")return;const c=new AbortController();(demoRequest?demoRequest("payout-details") as Promise<Destination>:adminClient().request<Destination>(path,{method:"POST",body:{action:"payout-details",orderId,refundId:r.id},signal:c.signal})).then(v=>{if(!c.signal.aborted){setDestination(v);setError("");}}).catch(e=>{if(!c.signal.aborted)setError(err(e));});return()=>c.abort();},[hasDestination,orderId,r.id,reload,stage,demoRequest]);
 const valid=draft.bank.trim()&&draft.accountHolder.trim()&&/^\d{6,20}$/.test(draft.accountNumber.replace(/[ -]/g,""));
 async function act(action:"register-destination"|"begin-payout"|"attest"){if(lock.current||action==="register-destination"&&!valid||action==="begin-payout"&&!destination||action==="attest"&&(!checked||!destination))return;lock.current=true;setBusy(true);setError("");try{
 const result=demoRequest?await demoRequest(action,draft) as {status?:string;changed?:boolean}:await adminClient().request<{status?:string;changed?:boolean}>(path,{method:"POST",body:{action,orderId,refundId:r.id,...(action==="register-destination"?draft:{})}});
 if(action==="register-destination"){setHasDestination(true);setDraft({bank:"",accountNumber:"",accountHolder:""});}
 else if(action==="begin-payout"){if(result.status==="COMPLETED"){setStage("success");setDestination(null);}else{setNewClaim(result.changed===true);setStage("sending");}}
 else{setStage("success");setDestination(null);}
 }catch(e){setError(err(e)+" 다시 송금하지 말고 최신 상태를 확인해 주세요.");}finally{lock.current=false;setBusy(false);}}
 const canCopy=canCopyRefundDetails(stage,busy,!!destination);
 async function copy(value:string,label:string){if(!canCopy)return;setCopied(await copyRefundText(value)?label+" 복사 완료":"복사하지 못했습니다. 값을 길게 눌러 직접 복사해 주세요.");}
 const close=()=>{if(!lock.current){setDestination(null);if(stage==="success"||stage==="sending"||hasDestination!==r.hasDestination)onDone();else onClose();}};
 const next=()=>{close();if(!demoRequest)router.push("/admin/deposits?view=refunds");};
 return <Modal title={stage==="success"?"환불이 완료되었습니다.":"환불 처리"} description={stage==="success"?undefined:"환불 계좌와 금액을 확인해 주세요."} busy={busy} onClose={close} footer={<div className="adm-pay-footer"><button type="button" data-close className="adm-btn" disabled={busy} onClick={close}>닫기</button>{stage==="success"?<button type="button" className="adm-btn adm-btn-primary" onClick={next}>다음 업무 처리 →</button>:<button type="button" className="adm-btn adm-btn-primary" disabled={busy||(!hasDestination?!valid:!destination||stage==="sending"&&!checked)} onClick={()=>void act(!hasDestination?"register-destination":stage==="ready"?"begin-payout":"attest")}>{busy?"처리 중…":!hasDestination?"환불 계좌 등록":stage==="ready"?"송금 처리 시작":"환불 완료"}</button>}</div>}>
 <div className="adm-pay-review"><section className="adm-pay-amount"><div><span>{stage==="success"?"환불 완료 금액":"환불할 금액"}</span><strong style={{userSelect:"text",WebkitUserSelect:"text"}}>{won(r.amountWon)}</strong></div>{stage==="success"?<span className="adm-pay-status"><i/>환불 완료</span>:<button type="button" className="adm-btn adm-btn-sm" disabled={!canCopy} onClick={()=>void copy(r.amountWon,"금액")}>복사</button>}</section>
 <dl className="adm-pay-facts"><dt>예매자</dt><dd>{customer??"—"}</dd>{sessionLabel&&<><dt>공연 회차</dt><dd>{sessionLabel}</dd></>}<dt>취소 좌석</dt><dd>{r.seatLabels.join(", ")} · {r.seatLabels.length}매</dd>{r.originalAmountWon!=null&&<><dt>기존 결제 금액</dt><dd>{won(r.originalAmountWon)}</dd></>}<dt>취소 수수료</dt><dd>{r.feeWon!=null?won(r.feeWon):"확인 필요"}</dd></dl>
 {stage!=="success"&&<section className="adm-refund-account"><h3>환불 계좌</h3>{!hasDestination?<div className="adm-refund-account-fields">{([["bank","은행"],["accountHolder","예금주"],["accountNumber","계좌번호"]] as const).map(([key,label])=><label key={key} className="adm-field">{label}<input className="adm-input" autoComplete="off" inputMode={key==="accountNumber"?"numeric":"text"} maxLength={key==="bank"?40:key==="accountHolder"?60:30} value={draft[key]} disabled={busy} onChange={e=>setDraft(v=>({...v,[key]:e.target.value}))}/></label>)}</div>:destination?<dl className="adm-pay-facts"><dt>은행</dt><dd>{destination.bank}</dd><dt>예금주</dt><dd>{destination.accountHolder}</dd><dt>계좌번호</dt><dd><span style={{userSelect:"text",WebkitUserSelect:"text"}}>{destination.accountNumber}</span> <button type="button" className="adm-btn adm-btn-sm" disabled={!canCopy} onClick={()=>void copy(destination.accountNumber,"계좌번호")}>복사</button></dd></dl>:<><p className="adm-hint">{error?"계좌를 확인하지 못했습니다.":"계좌 확인 중…"}</p>{error&&<button type="button" className="adm-btn adm-btn-sm" onClick={()=>setReload(n=>n+1)}>다시 확인</button>}</>}{copied&&<p role="status" className="adm-hint">{copied}</p>}</section>}
 <div className="adm-pay-effect"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M4 6h16v4a2 2 0 0 0 0 4v4H4v-4a2 2 0 0 0 0-4z"/><path strokeDasharray="2 2" d="M15 6v12"/></svg><span><b>{stage==="success"?"취소 및 환불 처리 완료":"티켓 취소 완료"}</b><small>{stage==="success"?"고객의 환불 상태가 갱신되었습니다.":"실제 환불 송금만 처리하면 됩니다."}</small></span></div>
 {stage==="ready"&&destination&&<p className="adm-hint">송금하기 전에 반드시 ‘송금 처리 시작’을 눌러 주세요.</p>}
 {stage==="sending"&&<><div className="adm-refund-sending"><b>송금 처리 중</b><p>{newClaim?"은행 앱에서 직접 송금해 주세요. 이미 송금했다면 다시 송금하지 마세요.":"이미 시작된 송금 업무입니다. 은행 내역과 담당자를 먼저 확인하고, 중복 송금하지 마세요."}</p></div><label className="adm-pay-check" data-checked={checked}><input type="checkbox" checked={checked} disabled={busy||!destination} onChange={e=>setChecked(e.target.checked)}/><span><b>실제 환불 송금을 완료했습니다.</b><small>계좌번호와 송금 금액을 확인했으며 중복 송금하지 않았습니다.</small></span></label></>}
 {error&&<p role="alert" className="adm-pay-error">{error}</p>}</div></Modal>;
}
function Prepare({orderId,seats,done,open,setOpen}:{orderId:string;seats:Seat[];done:(m:string)=>void;open:boolean;setOpen:(open:boolean)=>void}){
 const [ids,setIds]=useState<string[]>([]),[reason,setReason]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const lock=useRef(false),key=useRef<string|null>(null);
 const [registered,setRegistered]=useState(false),[addAccount,setAddAccount]=useState(false),[account,setAccount]=useState<Destination>({bank:"",accountNumber:"",accountHolder:""});
 const validAccount=!addAccount||!!(account.bank.trim()&&account.accountHolder.trim()&&/^\d{6,20}$/.test(account.accountNumber.replace(/[ -]/g,"")));
 const total=seats.filter(s=>ids.includes(s.id)).reduce((n,s)=>n+Number(s.price),0);
 const validReason=reasonError(reason)===null;
 function close(){if(lock.current)return;setOpen(false);if(registered)done("예매를 취소했습니다. 환불 업무에서 송금을 처리해 주세요.");setRegistered(false);setIds([]);setReason("");setAddAccount(false);setAccount({bank:"",accountNumber:"",accountHolder:""});setError("");key.current=null;}
 const change=()=>{key.current=null;setError("");};
 async function submit(){if(lock.current||!validReason||!validAccount||!ids.length||registered)return;lock.current=true;setBusy(true);setError("");
 try{key.current??=crypto.randomUUID();await adminClient().request(path,{method:"POST",idempotencyKey:key.current,body:{action:"cancel",orderId,orderItemIds:ids,reason:reason.trim(),...(addAccount?{destination:account}:{})}});setRegistered(true);}catch(e){setError(err(e)+" 상태를 새로고침하여 확인해 주세요.");}finally{lock.current=false;setBusy(false);}}
 return <>{open&&(registered?<Modal title="예매가 취소되었습니다." description="환불은 별도로 처리합니다." onClose={close} footer={<button type="button" className="adm-btn adm-btn-primary" onClick={close}>확인</button>}><div className="adm-order-confirm-amount"><span>환불 예정 금액</span><strong>{won(total)}</strong></div><p>{ids.length}매 · {seats.filter(s=>ids.includes(s.id)).map(s=>s.label).join(", ")}</p></Modal>:<Modal title="예매 취소" busy={busy} onClose={close} footer={<><button type="button" className="adm-btn" disabled={busy} onClick={close}>닫기</button><button type="button" className="adm-btn adm-btn-danger" disabled={busy||!validReason||!validAccount||!ids.length} onClick={()=>void submit()}>{busy?"처리 중…":`선택한 ${ids.length}매 취소`}</button></>}>
 <div className="adm-order-cancel-form adm-pay-review">
 <div className="adm-order-section-head"><h3>취소할 좌석</h3><button type="button" className="adm-order-text-action" disabled={busy} onClick={()=>{setIds(ids.length===seats.length?[]:seats.map(s=>s.id));change();}}>{ids.length===seats.length?"전체 해제":"전체 선택"}</button></div>
 <div className="adm-order-cancel-seats">{seats.map(s=><label key={s.id}><span><input type="checkbox" checked={ids.includes(s.id)} disabled={busy} onChange={e=>{setIds(old=>e.target.checked?[...old,s.id]:old.filter(id=>id!==s.id));change();}}/> {s.label}</span><span>{won(s.price)}</span></label>)}</div>
 <div className="adm-field"><label htmlFor="admin-cancel-reason">취소 사유</label><input id="admin-cancel-reason" className="adm-input" maxLength={300} disabled={busy} value={reason} onChange={e=>{setReason(e.target.value);change();}} placeholder="취소 사유를 입력해 주세요."/><span className="adm-hint">작업 기록에 남습니다. 개인정보를 입력하지 마세요.</span></div>
 <section className="adm-refund-account"><label className="adm-pay-check"><input type="checkbox" checked={addAccount} disabled={busy} onChange={e=>{setAddAccount(e.target.checked);change();}}/><span><b>환불 계좌 함께 등록 (선택)</b><small>나중에 등록해도 됩니다.</small></span></label>{addAccount&&<div className="adm-refund-account-fields">{([["bank","은행"],["accountHolder","예금주"],["accountNumber","계좌번호"]] as const).map(([k,label])=><label key={k} className="adm-field">{label}<input className="adm-input" maxLength={k==="bank"?40:k==="accountHolder"?60:30} autoComplete="off" inputMode={k==="accountNumber"?"numeric":"text"} value={account[k]} disabled={busy} onChange={e=>{setAccount(v=>({...v,[k]:e.target.value}));change();}}/></label>)}</div>}</section>
 <dl className="adm-order-ledger"><dt>취소 매수</dt><dd>{ids.length}매</dd><dt>취소 수수료</dt><dd>0원</dd></dl>
 <div className="adm-order-cancel-total"><span>환불 예정 금액</span><strong>{won(total)}</strong></div>
 <p className="adm-hint">미사용 티켓만 취소할 수 있습니다. 취소 즉시 티켓이 무효화되며 판매 조건에 따라 좌석이 반환됩니다. 환불은 별도 업무로 남습니다.</p>{error&&<p role="alert">{error}</p>}
 </div></Modal>)}</>;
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
 try{const data=await adminClient().request<{changed:boolean}>(path,{method:"POST",body:{action,orderId,refundId:r.id,...(action==="verify"?{transactionReference:reference,amountWon:Number(amount),sentAt:iso(time)}:{})}});setSent(true);if(action==="verify"){setModal("success");}else{setModal(null);done(action==="claim"?(data.changed?"송금 처리 시작을 기록했습니다.":"이미 처리 중입니다. 중복 송금하지 마세요."):action==="withdraw"?"송금 전 요청을 철회했습니다.":"환불 원장 및 티켓·좌석 처리를 완료했습니다.");}}catch(e){setError(err(e)+" 송금을 반복하지 말고 기록을 새로고침해 확인하세요.");}finally{lock.current=false;setBusy(false);}}
 return <article id={"refund-"+r.id} className="adm-refund-action"><div className="adm-refund-action-head"><Badge tone={r.status==="VERIFYING"?"amber":r.status==="COMPLETED"?"green":r.status==="REQUESTED"?"blue":"gray"}>{r.status==="REQUESTED"?"처리 시작 대기":r.status==="VERIFYING"?"송금 증빙 확인 필요":r.status==="COMPLETED"?"환불 완료":r.status==="WITHDRAWN"?"철회":r.status}</Badge><strong>{won(r.amountWon)}</strong></div><p>{r.seatLabels.join(", ")}</p>
 {r.seatsReleased&&<p>{r.customerCanceled?"고객 취소":"관리자 취소"} · 티켓 무효 처리 완료</p>}
 {r.completedAt&&<p>완료 {kst(r.completedAt)}</p>}
 {r.status==="REQUESTED"&&<div className="flex flex-wrap gap-2"><button type="button" className="adm-btn adm-btn-primary" onClick={()=>{setClaimChecked(false);setError("");setModal("claim");}} disabled={busy||sent}>송금 처리 시작</button>{!r.seatsReleased&&<button type="button" className="adm-work-action" onClick={()=>setModal("withdraw")} disabled={busy||sent}>접수 취소</button>}</div>}
 {r.status==="VERIFYING"&&<button type="button" className="adm-btn adm-btn-primary self-start" onClick={()=>{setChecked(false);setError("");setCopyNotice("");setModal("verify");}} disabled={busy||sent}>환불 처리 계속 →</button>}
 {modal==="claim"&&<Modal title="송금 처리 시작" description="환불 대상과 금액을 확인하세요. 송금 전 기존 처리 여부를 확인하세요." busy={busy} onClose={close} footer={<><button type="button" className="adm-btn" disabled={busy} onClick={close}>닫기</button><button type="button" className="adm-btn adm-btn-primary" disabled={busy||sent||!claimChecked} onClick={()=>void act("claim")}>송금 처리 시작</button></>}><div className="adm-receipt-focus"><b>{r.seatLabels.length}매 · {r.seatLabels.join(", ")}</b><strong>{won(r.amountWon)}</strong></div><label><input type="checkbox" checked={claimChecked} disabled={busy} onChange={e=>setClaimChecked(e.target.checked)}/> 요청과 환불액을 확인했습니다.</label>{error&&<p role="alert">{error}</p>}</Modal>}
 {modal==="withdraw"&&<Modal title="접수 취소" description="송금 처리 시작 전 접수만 철회할 수 있습니다." busy={busy} onClose={close} footer={<><button type="button" className="adm-btn" disabled={busy} onClick={close}>닫기</button><button type="button" className="adm-btn" disabled={busy||sent||!withdrawChecked} onClick={()=>void act("withdraw")}>접수 취소</button></>}><label><input type="checkbox" checked={withdrawChecked} disabled={busy} onChange={e=>setWithdrawChecked(e.target.checked)}/> 송금 전 요청 철회를 확인합니다.</label>{error&&<p role="alert">{error}</p>}</Modal>}
 {modal==="verify"&&<Modal title="환불 처리" description="이미 송금했는지 먼저 확인해 주세요. 결과가 불확실하면 다시 송금하지 마세요." busy={busy} onClose={close} footer={<button type="button" className="adm-btn" disabled={busy} onClick={close}>닫기</button>}><div className="adm-receipt-focus"><b>{r.seatLabels.length}매 · {r.seatLabels.join(", ")}</b><strong>{won(r.amountWon)}</strong></div><form className="flex flex-col gap-3" onSubmit={e=>{e.preventDefault();void act("verify");}}>
 <p>처리 시작 {r.claimedAt?kst(r.claimedAt):"기록 확인 필요"}</p>
 {r.hasDestination&&(destination?<><dl className="adm-order-ledger adm-refund-destination"><dt>은행</dt><dd>{destination.bank}</dd><dt>예금주</dt><dd>{destination.accountHolder}</dd><dt>계좌번호</dt><dd><span>{destination.accountNumber}</span> <button type="button" className="adm-order-text-action" onClick={()=>void copyValue(destination.accountNumber,"계좌번호")}>복사</button></dd><dt>송금 금액</dt><dd><strong>{won(r.amountWon)}</strong> <button type="button" className="adm-order-text-action" onClick={()=>void copyValue(r.amountWon,"송금 금액")}>복사</button></dd></dl>{copyNotice&&<p role="status" className="muted">{copyNotice}</p>}</>:
 <button type="button" className="adm-btn self-start" disabled={busy||sent} onClick={()=>void revealDestination()}>환불 계좌 확인 (인증 앱 필요)</button>)}
 {r.seatsReleased&&!r.hasDestination&&<p className="adm-hint">등록된 환불 계좌가 없습니다. 고객에게 직접 연락해 계좌를 확인하세요.</p>}
 <label>송금 참조번호<input required maxLength={100} className="adm-input block w-full" value={reference} disabled={busy||sent} onChange={e=>{setReference(e.target.value);setChecked(false);}}/></label>
 <label>송금 금액(원)<input required type="number" min="1" step="1" className="adm-input block w-full" value={amount} disabled={busy||sent} onChange={e=>{setAmount(e.target.value);setChecked(false);}}/></label>
 <label>송금 시각(한국 시간)<input required type="datetime-local" step="1" className="adm-input block w-full" value={time} disabled={busy||sent} onChange={e=>{setTime(e.target.value);setChecked(false);}}/></label>
 <label className="adm-order-confirm-check"><input type="checkbox" checked={checked} disabled={busy||sent} onChange={e=>setChecked(e.target.checked)}/><span>환불 계좌와 금액을 직접 확인하고 송금을 완료했습니다.</span></label>
 {error&&<p role="alert">{error}</p>}<button type="submit" className="adm-btn adm-btn-primary" disabled={busy||sent||!checked||Number(amount)!==Number(r.amountWon)}>환불 완료</button></form></Modal>}
 {modal==="success"&&<Modal title="환불이 완료되었습니다." description="환불 원장과 티켓 상태가 갱신되었습니다." onClose={close} footer={<button type="button" className="adm-btn adm-btn-primary adm-approval-done" onClick={close}>확인</button>}><div className="adm-approval-mark" aria-hidden="true">✓</div><div className="adm-receipt-focus"><b>{r.seatLabels.length}매 · {r.seatLabels.join(", ")}</b><strong>{won(r.amountWon)}</strong></div><p>{r.seatsReleased?"예매 취소 시 티켓과 좌석 처리가 완료되었습니다.":"기존 환불의 반환 좌석은 재판매 전 확인이 필요합니다."}</p></Modal>}
 {error&&<p role="alert">{error}</p>}</article>;
}
