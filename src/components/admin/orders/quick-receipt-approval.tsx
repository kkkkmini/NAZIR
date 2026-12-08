"use client";
import {useRef,useState} from "react";
import {adminClient} from "../api/client";
import {ConfirmDialog} from "../ui/primitives";
import {formatWon,formatDateTime} from "../model/format";
export function QuickReceiptApproval({orderId,amount,payer,deadline,onDone}:{orderId:string;amount:string;payer:string|null;deadline:string;onDone:(message:string)=>void}){
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState<unknown>(null);const lock=useRef(false);
 async function approve(){if(lock.current)return;lock.current=true;setBusy(true);setError(null);try{const r=await adminClient().request<{kind:string}>("/admin/manual-transfer/attest",{method:"POST",body:{orderId,amountWon:Number(amount),assertion:"MATCHED_TIMELY_UNUSED_DEPOSIT"}});if(r.kind!=="sold"&&r.kind!=="already_applied")throw Error("처리 결과를 확인해 주세요.");setOpen(false);onDone(r.kind==="sold"?"예매가 확정되었습니다.":"이미 승인된 예매입니다.");}catch(e){setError(e);}finally{lock.current=false;setBusy(false);}}
 return <><button type="button" className="adm-btn adm-btn-primary" disabled={!payer||busy} onClick={()=>{setError(null);setOpen(true);}}>입금 확인 및 예매 확정</button>{open&&<ConfirmDialog title="입금 확인 및 예매 확정" description="은행 앱에서 아래 조건을 모두 확인한 경우에만 승인하세요. 테스트에서는 가상 입금만 확인합니다." confirmLabel="예매 확정" busy={busy} error={error} onClose={()=>setOpen(false)} onConfirm={()=>void approve()}><div className="adm-receipt-focus"><div className="adm-receipt-focus-data"><div><span>입금자</span><b>{payer}</b></div><div><span>금액</span><b>{formatWon(amount)}</b></div></div><p>입금 기한 {formatDateTime(deadline,true)}</p></div><p>기한 내 입금이며 다른 주문에 사용하지 않은 거래임을 확인합니다. 승인 후 즉시 티켓이 발급됩니다.</p></ConfirmDialog>}</>;
}
