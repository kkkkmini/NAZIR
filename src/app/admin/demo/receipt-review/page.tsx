"use client";
import {useState} from "react";
import {ReceiptConfirmView,ReceiptSuccessView,ReceiptSalesRates} from "@/components/admin/orders/receipt-review-view";
import {ConfirmReceipt} from "@/components/admin/orders/manual-transfer-panel";
import {receiptSummary} from "@/components/admin/model/receipt-summary";
import {RefreshButton} from "@/components/admin/ui/primitives";
const facts={amount:"160000",payer:"김나지르",customer:"김나지르",sessionLabel:"1회 · 2/12(금) 16:00",seatLabel:"4매 · G열 12–15번",deadline:"2027-02-12T06:30:00Z"};
const row={id:"sample",status:"PENDING",order_number:"NZ-202702-000001",total_amount:"160000",customerName:"김나지르",customerPhone:null,depositSenderName:"김나지르",deposit_due_at:facts.deadline,hold_expires_at:"2027-02-12T06:40:00Z",deposit_reported_at:null,server_now:"2027-02-12T06:20:00Z",phase:"REPORTED"};
export default function ReceiptReviewPage(){
 const [stage,setStage]=useState<"none"|"confirm"|"exception"|"success">("none");
 const [notice,setNotice]=useState("");
 const [refreshing,setRefreshing]=useState(false);
 const close=()=>setStage("none");
 return <div style={{maxWidth:780,padding:"24px 0"}}><div className="adm-page-head"><div><h1>입금 처리 디자인 검수</h1><p>운영 화면과 동일한 React 컴포넌트 · 가상 데이터 · 실제 거래 없음</p></div><div className="adm-actions"><RefreshButton disabled={refreshing} onClick={()=>{setRefreshing(true);window.setTimeout(()=>setRefreshing(false),650);}}/></div></div><div className="adm-panel"><div className="adm-panel-body" style={{display:"grid",gap:14}}><button className="adm-btn adm-btn-primary" onClick={()=>setStage("confirm")}>01 · 정상 입금 확인</button><button className="adm-btn" onClick={()=>setStage("exception")}>02 · 입금 내역 불일치</button><button className="adm-btn" onClick={()=>setStage("success")}>03 · 예매 확정 완료</button>{notice&&<p role="status">{notice}</p>}</div></div>
 {stage==="confirm"&&<ReceiptConfirmView data={facts} onClose={close} onConfirm={()=>setStage("success")} onException={()=>setStage("exception")}/>}
 {stage==="exception"&&<ConfirmReceipt row={row} summary={receiptSummary([],false,"0","160000")} hasPrior={false} title="입금 내역 불일치" onClose={close} submitReceipt={async body=>({kind:"exception",reason:body.amountWon<160000?"UNDERPAID":body.amountWon>160000?"OVERPAID":"REVIEW_ONLY"})} done={m=>{setNotice(m+" (가상 검수)");close();}}/>}
 {stage==="success"&&<ReceiptSuccessView data={facts} sales={<ReceiptSalesRates session={{sold:48,open:171}} total={{sold:216,open:1026}}/>} onClose={close} onNext={()=>{setNotice("입금 확인 목록으로 이동 (검수용)");close();}}/>}
 </div>;
}
