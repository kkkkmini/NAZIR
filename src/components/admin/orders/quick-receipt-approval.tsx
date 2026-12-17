"use client";
import {useRef,useState} from "react";
import {adminClient} from "../api/client";
import {ConfirmDialog,Modal} from "../ui/primitives";
import {formatWon,formatDateTime} from "../model/format";
import {useSessionDirectory} from "../ui/sessions";
import {useAdminRouter} from "../ui/link";

function SalesAfterApproval({sessionId}:{sessionId?:string}){
 const dir=useSessionDirectory();
 if(dir.status==="error")return <div className="adm-receipt-stats"><p className="adm-hint">예매율을 불러오지 못했습니다.</p><button className="adm-btn adm-btn-sm" type="button" onClick={dir.reload}>다시 조회</button></div>;
 if(!dir.data||dir.status==="loading")return <p className="adm-hint" role="status">최신 예매율 조회 중…</p>;
 const session=dir.byId.get(sessionId??"");
 if(!session)return <p className="adm-hint">해당 회차의 예매율을 확인할 수 없습니다.</p>;
 const totals=dir.sessions.filter(s=>s.show.id===session.show.id).reduce((a,s)=>({sold:a.sold+s.seats.sold,open:a.open+s.seats.total-s.seats.blocked}),{sold:0,open:0});
 const sold=session.seats.sold,open=session.seats.total-session.seats.blocked;
 const rate=(n:number,d:number)=>d>0?Math.round(n/d*1000)/10:null;
 const one=rate(sold,open),all=rate(totals.sold,totals.open);
 const display=(v:number|null)=>v===null?"—":v.toLocaleString("ko-KR",{minimumFractionDigits:1,maximumFractionDigits:1})+"%";
 return <div className="adm-receipt-stats" aria-label="최신 예매율">
  <div className="adm-receipt-session-rate"><svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="26" fill="none" stroke="var(--adm-line)" strokeWidth="6"/><circle cx="32" cy="32" r="26" fill="none" stroke="currentColor" strokeWidth="6" pathLength="100" strokeDasharray={Math.max(0,Math.min(100,one??0))+" 100"} transform="rotate(-90 32 32)"/></svg><div><span>해당 회차 예매율</span><strong>{display(one)}</strong><small>{sold} / {open}석</small></div></div>
  <div className="adm-receipt-overall"><div><span>전체 공연 예매율</span><b>{display(all)}</b></div><div className="adm-receipt-progress" aria-hidden="true"><span style={{width:Math.max(0,Math.min(100,all??0))+"%"}}/></div><small>{totals.sold} / {totals.open}석 · 판매 가능 좌석 기준</small></div>
 </div>;
}

export function QuickReceiptApproval({orderId,amount,payer,deadline,onDone,customer,sessionLabel,seatLabel,sessionId,compact=false,onOpenChange,onException}:{orderId:string;amount:string;payer:string|null;deadline:string;onDone:(message:string)=>void;customer?:string|null;sessionLabel?:string;seatLabel?:string;sessionId?:string;compact?:boolean;onOpenChange?:(open:boolean)=>void;onException?:()=>void}){
 const router=useAdminRouter();
 const [stage,setStage]=useState<"closed"|"confirm"|"success">("closed"),[busy,setBusy]=useState(false),[error,setError]=useState<unknown>(null),[result,setResult]=useState("");const lock=useRef(false);
 const [verified,setVerified]=useState(false);
 function close(){if(lock.current)return;setStage("closed");setVerified(false);onOpenChange?.(false);if(stage==="success")onDone(result);}
 async function approve(){if(lock.current||!verified)return;lock.current=true;setBusy(true);setError(null);try{const r=await adminClient().request<{kind:string}>("/admin/manual-transfer/attest",{method:"POST",body:{orderId,amountWon:Number(amount),assertion:"MATCHED_TIMELY_UNUSED_DEPOSIT"}});if(r.kind!=="sold"&&r.kind!=="already_applied")throw Error("처리 결과를 확인해 주세요.");setResult(r.kind==="sold"?"예매가 확정되었습니다.":"이미 승인된 예매입니다.");setStage("success");}catch(e){setError(e);}finally{lock.current=false;setBusy(false);}}
 const facts=<dl className="adm-approval-facts">{customer&&<><dt>예매자</dt><dd>{customer}</dd></>}{sessionLabel&&<><dt>공연 회차</dt><dd>{sessionLabel}</dd></>}{seatLabel&&<><dt>예매 좌석</dt><dd>{seatLabel}</dd></>}</dl>;
 return <>
 <button type="button" className={compact?"adm-work-action":"adm-btn adm-btn-primary"} disabled={!payer||busy} onClick={()=>{setError(null);setVerified(false);setStage("confirm");onOpenChange?.(true);}}>{compact?"확인하기 →":"입금 확인"}</button>
 {stage==="confirm"&&<ConfirmDialog title="입금 확인" description="은행 계좌의 실제 입금 내역과 대조해 주세요." confirmLabel="입금 확인 및 예매 확정" confirmDisabled={!verified} busy={busy} error={error} onClose={close} onConfirm={()=>void approve()}>
 <div className="adm-order-confirm-facts"><div className="adm-order-confirm-amount"><span>확인할 입금액</span><strong>{formatWon(amount)}</strong></div>{facts}<dl className="adm-approval-facts"><dt>입금자명</dt><dd>{payer}</dd><dt>입금 기한</dt><dd>{formatDateTime(deadline,true)}</dd></dl></div>
 <label className="adm-receipt-verify"><input type="checkbox" checked={verified} disabled={busy} onChange={e=>setVerified(e.target.checked)}/><span><b>실제 입금 내역을 확인했습니다.</b><small>입금자명과 금액이 일치하고, 기한 내 입금되었으며, 이미 처리한 거래가 아닌지 확인했습니다.</small></span></label>
 <p className="adm-hint">확정하면 고객의 티켓이 발급됩니다.</p>
 {onException&&<button type="button" className="adm-work-action" disabled={busy} onClick={()=>{close();onException();}}>입금 내역 불일치 →</button>}
 </ConfirmDialog>}
 {stage==="success"&&<Modal title={result} onClose={close} footer={<><button type="button" className="adm-btn" onClick={close}>닫기</button><button type="button" className="adm-btn adm-btn-primary" onClick={()=>{close();router.push("/admin/deposits?view=reported");}}>다음 업무 처리 →</button></>}>
 <div className="adm-receipt-success"><div className="adm-order-confirm-amount"><span>결제 금액</span><strong>{formatWon(amount)}</strong></div>{facts}<SalesAfterApproval sessionId={sessionId}/></div>
 </Modal>}
 </>;
}
