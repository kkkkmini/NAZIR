"use client";

import { useState } from "react";
import { TransferDetails } from "./manual-transfer-checkout";
import { OrderSourceSurvey } from "./order-source-survey";
import type { OrderView } from "@/server/booking/order-read";

export function SurveyPreview({ now }: { now: string }) {
  const [reported, setReported] = useState(false);
  const [version, setVersion] = useState(0);
  const order: OrderView & {viewer:{purpose:"BOOKING"}} = {
    orderId:"survey-preview-fixture",orderNumber:"NZ-DEMO-000001",
    status:"PENDING",totalAmount:80000,currency:"KRW",paymentMode:"MANUAL_TRANSFER",
    holdExpiresAt:new Date(Date.parse(now)+20*60000).toISOString(),
    depositDueAt:new Date(Date.parse(now)+10*60000).toISOString(),
    depositReportedAt:reported?now:null,transferPhase:reported?"REPORTED":"DEPOSIT_OPEN",
    serverNow:now,createdAt:now,paidAt:null,showId:"demo",showTitle:"나지르",
    sessionId:"demo",startsAt:"2027-02-12T19:30:00+09:00",venueName:"루미나아트홀",
    viewer:{purpose:"BOOKING"},
    items:[
      {sessionSeatId:"demo-1",seatLabel:"C열 9번",seatKey:"C09",price:40000,ticketNumber:null,ticketStatus:null},
      {sessionSeatId:"demo-2",seatLabel:"C열 10번",seatKey:"C10",price:40000,ticketNumber:null,ticketStatus:null},
    ],
  };
  return <div className="mx-auto grid w-full max-w-2xl gap-6 md:gap-8">
    <div className="rounded border border-rule bg-wash p-3 text-sm leading-relaxed text-char-2">
      <p className="font-semibold text-char">설문 Preview · 가상 주문</p>
      <p>실제 운영 화면을 재사용한 검토용입니다. 실제 송금이나 주문 생성은 없으며, 입력한 답변은 서버에 저장되지 않습니다.</p>
      <button type="button" className="mt-2 min-h-10 underline underline-offset-4" onClick={()=>{setReported(false);setVersion(v=>v+1);}}>처음부터 다시 보기</button>
    </div>
    <TransferDetails key={version} order={order} busy={false} stale={false} report={()=>setReported(true)} refresh={()=>{}} survey={<OrderSourceSurvey onSave={async()=>{ /* local UI demonstration only */ }}/>} />
    <button type="button" className="min-h-11 rounded border border-rule px-3 text-sm font-medium text-char" onClick={()=>{setReported(false);setVersion(v=>v+1);}}>내 예매 확인 (시안 초기화)</button>
  </div>;
}
