"use client";
import {SmsPanel} from "./manual-sms";
import {useRef,useState} from "react";
import {adminClient} from "../api/client";
import {ReceiptConfirmView,ReceiptSuccessView,ReceiptSalesRates} from "./receipt-review-view";
import {useSessionDirectory} from "../ui/sessions";
import {useAdminRouter} from "../ui/link";

function SalesAfterApproval({sessionId}:{sessionId?:string}){
 const dir=useSessionDirectory();
 if(dir.status==="error")return <div className="adm-receipt-stats"><p className="adm-hint">예매율을 불러오지 못했습니다.</p><button className="adm-btn adm-btn-sm" type="button" onClick={dir.reload}>다시 조회</button></div>;
 if(!dir.data||dir.status==="loading")return <p className="adm-hint" role="status">최신 예매율 조회 중…</p>;
 const session=dir.byId.get(sessionId??"");
 if(!session)return <p className="adm-hint">해당 회차의 예매율을 확인할 수 없습니다.</p>;
 const totals=dir.sessions.filter(s=>s.show.id===session.show.id).reduce((a,s)=>({sold:a.sold+s.seats.sold,open:a.open+s.seats.total-s.seats.blocked}),{sold:0,open:0});
 return <ReceiptSalesRates session={{sold:session.seats.sold,open:session.seats.total-session.seats.blocked}} total={totals}/>;
}

export function QuickReceiptApproval({orderId,amount,payer,deadline,onDone,customer,sessionLabel,seatLabel,sessionId,reviewId,compact=false,onOpenChange,onException}:{orderId:string;amount:string;payer:string|null;deadline:string;onDone:(message:string)=>void;customer?:string|null;sessionLabel?:string;seatLabel?:string;sessionId?:string;reviewId?:string;compact?:boolean;onOpenChange?:(open:boolean)=>void;onException?:()=>void}){
 const router=useAdminRouter();
 const [stage,setStage]=useState<"closed"|"confirm"|"success">("closed"),[busy,setBusy]=useState(false),[error,setError]=useState<unknown>(null),[result,setResult]=useState("");const lock=useRef(false);
 function close(){if(lock.current)return;setStage("closed");onOpenChange?.(false);if(stage==="success")onDone(result);}
 async function approve(){if(lock.current)return;lock.current=true;setBusy(true);setError(null);try{const r=await adminClient().request<{kind:string}>("/admin/manual-transfer/attest",{method:"POST",body:{orderId,amountWon:Number(amount),assertion:"MATCHED_TIMELY_UNUSED_DEPOSIT",...(reviewId?{reviewId}:{})}});if(r.kind!=="sold"&&r.kind!=="already_applied")throw Error("처리 결과를 확인해 주세요.");setResult(r.kind==="sold"?"예매가 확정되었습니다.":"이미 승인된 예매입니다.");setStage("success");}catch(e){setError(e);}finally{lock.current=false;setBusy(false);}}
 const data={amount,payer,deadline,customer,sessionLabel,seatLabel};
 return <>
 <button type="button" className={compact?"adm-work-action":"adm-btn adm-btn-primary"} disabled={!payer||busy} onClick={()=>{setError(null);setStage("confirm");onOpenChange?.(true);}}>{compact?"확인하기 →":"입금 확인"}</button>
 {stage==="confirm"&&<ReceiptConfirmView data={data} busy={busy} error={error} onClose={close} onConfirm={()=>void approve()} onException={onException?()=>{close();onException();}:undefined}/>}
 {stage==="success"&&<ReceiptSuccessView sms={<SmsPanel orderId={orderId} success/>} data={data} title={result} sales={<SalesAfterApproval sessionId={sessionId}/>} onClose={close} onNext={()=>{close();router.push("/admin/deposits?view=reported");}}/>}
 </>;
}
