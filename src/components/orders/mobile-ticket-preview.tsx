"use client";

import { useEffect, useRef, useState } from "react";
import { timeFmt, weekdayFmt } from "@/components/booking/format";
import type { OrderListItem } from "@/server/orders/order-list-types";
import { displayTickets, firstTicketIndex } from "./customer-order-model";

const dateFmt=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Seoul",month:"2-digit",day:"2-digit"});
const shortDate=(date:Date)=>dateFmt.formatToParts(date).filter(p=>p.type==="month"||p.type==="day").reduce<Record<string,string>>((a,p)=>({...a,[p.type]:p.value}),{});
// Fixed non-admission payload: NAZIR-DEMO-NOT-VALID-FOR-ENTRY. No order data, token, or personal information.
const DEMO_QR=[
"1111111011001001101111111","1000001011101110101000001","1011101000111011001011101","1011101011010000101011101","1011101001011010001011101","1000001000100111101000001","1111111010101010101111111","0000000010101001000000000","1011011100000100101001011","0010010000101010011101010","0100101001101110100111100","1000010100100010111100100","0101001100111001100100110","0101000001111010111000100","0111101011110111001000010","1011100110110000100011011","0000101001001011111111010","0000000010000000100010100","1111111011000110101011111","1000001011010111100010101","1011101001100110111111011","1011101011100001101011101","1011101010000011000101110","1000001000011111011111001","1111111011110000011100101"];
const qrPath=DEMO_QR.flatMap((row,y)=>Array.from(row,(v,x)=>v==="1"?"M"+(x+4)+" "+(y+4)+"h1v1h-1z":"")).join("");
function DemoQr(){return <svg viewBox="0 0 33 33" role="img" aria-label="디자인 예시 QR, 입장 불가" className="mx-auto size-[min(11.25rem,52vw)] bg-white" shapeRendering="crispEdges"><path fill="#000" d={qrPath}/></svg>}
function Arrow({next=false}:{next?:boolean}){return <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.6"><path d={next?"m9 5 7 7-7 7":"m15 5-7 7 7 7"} strokeLinecap="round" strokeLinejoin="round"/></svg>}

export function MobileTicketPreview({ showTitle, startsAt, venue, items, canceledCount=0 }: { showTitle:string;startsAt:string;venue:string;items:OrderListItem["items"];canceledCount?:number }) {
  const tickets=displayTickets(items);
  const [selectedId,setSelectedId]=useState(()=>tickets[firstTicketIndex(tickets)]?.seatId);
  const found=tickets.findIndex(t=>t.seatId===selectedId);
  const current=found>=0?found:firstTicketIndex(tickets), ticket=tickets[current];
  const touchStart=useRef<{x:number;y:number}|null>(null);
  const selectedTab=useRef<HTMLButtonElement|null>(null);
  useEffect(()=>{const tab=selectedTab.current, strip=tab?.parentElement;if(!tab||!strip)return;const a=tab.getBoundingClientRect(), b=strip.getBoundingClientRect();if(a.left<b.left)strip.scrollLeft+=a.left-b.left;else if(a.right>b.right)strip.scrollLeft+=a.right-b.right;},[current]);
  if(!ticket)return <p role="status" className="border-y border-rule py-6 text-sm text-char-2">확인 가능한 발권 티켓이 없습니다. 예매 상세에서 상태를 확인해 주세요.</p>;
  const used=ticket.ticketStatus==="USED", date=new Date(startsAt), parts=shortDate(date);
  const label=ticket.label.replace(/\s+/g,"");
  const pick=(i:number)=>{const t=tickets[i];if(t)setSelectedId(t.seatId);};
  const move=(delta:number)=>pick(current+delta);
  return <section aria-label="모바일 티켓" className="mx-auto grid w-full max-w-[25rem] gap-4">
    <article aria-label={ticket.label+" 티켓"} className="touch-pan-y overflow-hidden rounded-2xl bg-[#191919] text-white shadow-[0_8px_24px_#00000016]"
      onTouchStart={e=>{const t=e.touches[0];touchStart.current=t?{x:t.clientX,y:t.clientY}:null;}} onTouchCancel={()=>{touchStart.current=null;}} onTouchEnd={e=>{const t=e.changedTouches[0],start=touchStart.current;touchStart.current=null;if(!t||!start)return;const dx=t.clientX-start.x,dy=t.clientY-start.y;if(Math.abs(dx)>45&&Math.abs(dx)>Math.abs(dy)*1.5)move(dx<0?1:-1);}}>
      <div className="flex items-center justify-between gap-3 px-5 pb-5 pt-6 sm:px-6">
        <div className="min-w-0">
          <p className="font-[Arial,Helvetica,sans-serif] text-[clamp(2.35rem,10vw,2.7rem)] font-extrabold leading-none tracking-[-0.065em]">NAZIR</p>
          <p className="mt-2 text-xs text-white/65 sm:text-sm">뮤지컬 〈{showTitle}〉</p>
        </div>
        <p aria-live="polite" aria-label={`${current+1}번째 티켓, 전체 ${tickets.length}매`} className="shrink-0 text-[1.35rem] font-medium tabular-nums tracking-tight">{String(current+1).padStart(2,"0")}<span className="text-xs font-normal text-white/55">/{String(tickets.length).padStart(2,"0")}</span></p>
      </div>
      <div className="mx-5 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-t border-white/15 py-5 sm:mx-6">
        <div className="min-w-0">
          <p className="text-[0.6875rem] font-semibold text-white/65">관람 일시</p>
          <p className="mt-2 whitespace-nowrap text-[clamp(0.95rem,4.5vw,1.2rem)] font-bold tabular-nums tracking-tight">{parts.month}.{parts.day} <span className="text-xs">({weekdayFmt.format(date)})</span> {timeFmt.format(date)}</p>
          <p className="mt-2 break-keep text-xs text-white/65 sm:text-sm">{venue}</p>
        </div>
        <div className="max-w-[8rem] border-l border-white/15 pl-3 text-right">
          <p className="text-[0.625rem] font-semibold tracking-wide text-white/65">SEAT · 좌석</p>
          <p className="mt-1 break-all text-[clamp(2rem,10vw,2.75rem)] font-extrabold leading-none tracking-[-0.055em]">{label}</p>
        </div>
      </div>
      <div className="mx-3 mb-3 rounded-lg bg-white px-4 py-5 text-center text-neutral-950">
        {used?<div className="grid min-h-[13.5rem] place-content-center justify-items-center gap-2"><svg viewBox="0 0 48 48" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" className="size-12"><circle cx="24" cy="24" r="20"/><path d="m15 24 6 6 12-13" strokeLinecap="round" strokeLinejoin="round"/></svg><p className="font-bold">사용 완료</p><p className="text-xs text-neutral-500">이미 사용된 티켓입니다.</p></div>:<><DemoQr/><p className="mt-2 text-sm font-bold">입장용 QR 발급 전</p><p className="mt-1 text-xs font-semibold text-neutral-600">DEMO · 입장 불가</p></>}
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-white/15 px-5 py-4 sm:px-6">
        <div className="min-w-0"><p className="text-[0.625rem] tracking-wide text-white/65">TICKET NO.</p><p className="mt-0.5 break-all text-sm font-bold tabular-nums">{ticket.ticketNumber}</p></div>
        <p className="flex shrink-0 items-center gap-1.5 text-xs font-semibold text-white/90"><span aria-hidden className="size-1.5 rounded-full bg-white/80"/>{used?"사용 완료":"발권 완료"}</p>
      </div>
    </article>
    {tickets.length>1&&<nav aria-label="좌석별 티켓 전환" className="grid grid-cols-[40px_minmax(0,1fr)_40px] items-center gap-2">
      <button type="button" aria-label="이전 티켓" disabled={current===0} onClick={()=>move(-1)} className="grid min-h-11 place-items-center rounded-sm disabled:opacity-25"><Arrow/></button>
      <div className="flex min-w-0 gap-3 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {tickets.map((t,i)=><button key={t.seatId} ref={current===i?selectedTab:undefined} type="button" aria-label={t.label+" 티켓 보기"} aria-current={current===i?"true":undefined} onClick={()=>pick(i)} className={"grid min-h-12 min-w-[3rem] flex-1 basis-0 shrink-0 gap-2 py-2 text-sm tabular-nums "+(current===i?"font-bold text-char":"text-char-3")}><span className="whitespace-nowrap text-center">{t.label.replace(/\s+/g,"")}</span><span aria-hidden className={"h-0.5 w-full rounded-full "+(current===i?"bg-char":"bg-neutral-300")}/></button>)}
      </div>
      <button type="button" aria-label="다음 티켓" disabled={current===tickets.length-1} onClick={()=>move(1)} className="grid min-h-11 place-items-center rounded-sm disabled:opacity-25"><Arrow next/></button>
    </nav>}
    {canceledCount>0&&<p className="text-center text-xs text-char-3">취소된 티켓 {canceledCount}매는 예매 상세에서 확인할 수 있습니다.</p>}
  </section>;
}
