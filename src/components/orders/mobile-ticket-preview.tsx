"use client";

import { useRef, useState } from "react";
import { fullFmt } from "@/components/booking/format";
import type { OrderListItem } from "@/server/orders/order-list-types";
import { displayTickets, firstTicketIndex } from "./customer-order-model";

export function MobileTicketPreview({ showTitle, startsAt, venue, orderNumber, items, canceledCount=0 }: { showTitle: string; startsAt: string; venue: string; orderNumber: string; items: OrderListItem["items"]; canceledCount?:number }) {
  const tickets=displayTickets(items);
  const [index,setIndex]=useState(()=>firstTicketIndex(tickets));
  const touchStart=useRef<{x:number;y:number}|null>(null);
  const current=Math.max(0,Math.min(index,tickets.length-1));
  const ticket=tickets[current];
  if(!ticket)return <p role="status" className="border-y border-rule py-6 text-sm text-char-2">확인 가능한 발권 티켓이 없습니다. 예매 상세에서 상태를 확인해 주세요.</p>;
  const used=ticket.ticketStatus==="USED";
  function move(delta:number){setIndex(Math.max(0,Math.min(current+delta,tickets.length-1)));}
  return <section aria-label="모바일 티켓" className="mx-auto grid w-full max-w-[25rem] gap-4">
    <div className="overflow-hidden rounded-lg border border-rule bg-paper touch-pan-y" onTouchStart={e=>{const t=e.touches[0];touchStart.current=t?{x:t.clientX,y:t.clientY}:null;}} onTouchCancel={()=>{touchStart.current=null;}} onTouchEnd={e=>{const t=e.changedTouches[0],start=touchStart.current;touchStart.current=null;if(!t||!start)return;const dx=t.clientX-start.x,dy=t.clientY-start.y;if(Math.abs(dx)>50&&Math.abs(dx)>Math.abs(dy)*1.5)move(dx<0?1:-1);}}>
      <div className={`${used?"bg-[#696762]":"bg-[#292824]"} px-6 py-6 text-white`}>
        <p className="text-[0.625rem] font-semibold tracking-[0.2em] text-[#e2d2b3]">MUSICAL · MOBILE TICKET</p>
        <p className="mt-2 text-center font-serif text-4xl tracking-[0.18em]">NAZIR</p>
        <p className="mt-1 text-center text-sm text-[#eee8dc]">{showTitle}</p>
      </div>
      <div className="grid gap-3 px-5 py-5" aria-live="polite">
        <div className="flex items-center justify-between gap-2"><p className="text-xs font-semibold tracking-wider text-char-3">SEAT NUMBER</p><p className="rounded-sm border border-rule px-2 py-1 text-xs font-medium">{used?"사용 완료":"발권 완료"}</p></div>
        <p className="text-center text-3xl font-bold tracking-tight">{ticket.label}</p>
        <div className="grid gap-1 border-t border-rule pt-3"><p className="text-sm font-semibold">{fullFmt.format(new Date(startsAt))}</p><p className="text-sm text-char-2">{venue}</p></div>
      </div>
      <div className="grid justify-items-center gap-2 border-t border-dashed border-rule px-5 py-5 text-center">
        <div className="grid min-h-32 w-full place-content-center gap-2 rounded-sm border border-rule bg-wash p-4">
          <p className="font-semibold">{used?"이미 사용된 티켓입니다.":"입장 검증 준비 중"}</p><p className="text-xs leading-relaxed text-char-2">{used?"입장용 QR을 표시하지 않습니다.":"현재 티켓은 예매 확인용입니다. 실제 입장용 QR은 아직 발급되지 않습니다."}</p>
        </div>
        <p className="text-xs text-char-3">티켓 번호</p><p className="break-all text-sm font-semibold tabular-nums">{ticket.ticketNumber}</p>
        <p className="break-all text-xs text-char-3">예매 번호 {orderNumber}</p>
      </div>
    </div>
    {tickets.length>1&&<div className="flex items-center justify-between gap-3">
      <button type="button" aria-label="이전 티켓" disabled={current===0} onClick={()=>move(-1)} className="min-h-12 min-w-12 rounded-full border border-rule text-xl disabled:opacity-30">‹</button>
      <div className="grid justify-items-center gap-2"><p aria-live="polite" className="text-sm font-semibold tabular-nums">{current+1} / {tickets.length}매</p><div className="flex gap-1">{tickets.map((t,i)=><button key={t.seatId} type="button" aria-label={`${t.label} 티켓 보기`} aria-current={current===i?"true":undefined} onClick={()=>setIndex(i)} className="grid h-8 min-w-6 place-items-center"><span className={`h-1.5 rounded-full ${current===i?"w-4 bg-char":"w-1.5 bg-rule"}`}/></button>)}</div></div>
      <button type="button" aria-label="다음 티켓" disabled={current===tickets.length-1} onClick={()=>move(1)} className="min-h-12 min-w-12 rounded-full border border-rule text-xl disabled:opacity-30">›</button>
    </div>}
    <div className="grid gap-2 rounded border border-rule p-3">
      <h2 className="px-2 text-sm font-bold">예매한 티켓</h2>
      {tickets.map((t,i)=><button key={t.seatId} type="button" aria-current={current===i?"true":undefined} onClick={()=>setIndex(i)} className={`flex min-h-11 items-center justify-between gap-2 rounded-sm px-2 text-left text-sm ${current===i?"bg-wash font-semibold":"hover:bg-wash"}`}><span>{t.label}</span><span className="text-xs text-char-2">{t.ticketStatus==="USED"?"사용 완료":"발권 완료"} ›</span></button>)}
      {canceledCount>0&&<p className="px-2 text-xs text-char-3">취소된 티켓 {canceledCount}매는 예매 상세에서 확인할 수 있습니다.</p>}
    </div>
  </section>;
}
