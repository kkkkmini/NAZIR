"use client";
import {useState,useCallback,useRef} from "react";
import {RefundPayoutDialog} from "@/components/admin/orders/manual-refund-panel";
const sample={id:"demo-refund",status:"REQUESTED",amountWon:"40000",seatLabels:["G열 13번"],claimedAt:null,completedAt:null,customerCanceled:true,seatsReleased:true,hasDestination:true};
const account={bank:"카카오뱅크",accountHolder:"김나지르",accountNumber:"3333000000000"};
export default function RefundReviewPage(){
 const [stage,setStage]=useState<"none"|"normal"|"missing"|"resume">("none");
 const [notice,setNotice]=useState("");
 const sampleAccount=useRef(account);
 const demoRequest=useCallback(async(action:string,draft?:typeof account)=>{if(action==="payout-details")return sampleAccount.current;if(action==="register-destination"){if(!draft)throw Error("계좌를 입력하세요.");sampleAccount.current=draft;}return {status:action==="attest"?"COMPLETED":"VERIFYING",changed:true};},[]);
 const close=()=>setStage("none");
 return <div style={{maxWidth:760,padding:"24px 0"}}><h1>환불 처리 디자인 검수</h1><p className="adm-hint">실제 운영 React 컴포넌트 · 가상 데이터 · 실제 거래 없음</p><div style={{display:"grid",gap:12,marginTop:20}}><button className="adm-btn adm-btn-primary" onClick={()=>{sampleAccount.current=account;setStage("normal");}}>01 · 고객 환불 신청</button><button className="adm-btn" onClick={()=>{sampleAccount.current=account;setStage("missing");}}>02 · 관리자 취소 / 계좌 등록</button><button className="adm-btn" onClick={()=>{sampleAccount.current=account;setStage("resume");}}>03 · 이미 시작한 송금 확인</button>{notice&&<p role="status">{notice}</p>}</div>{stage!=="none"&&<RefundPayoutDialog key={stage} orderId="demo-order" refund={{...sample,status:stage==="resume"?"VERIFYING":"REQUESTED",hasDestination:stage!=="missing",customerCanceled:stage!=="missing"}} customer="김나지르" sessionLabel="1회 · 2/12(금) 16:00" demoRequest={demoRequest} onClose={close} onDone={()=>{setNotice("가상 검수 상태를 갱신했습니다.");close();}}/>}</div>;
}
