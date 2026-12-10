"use client";

import { useState } from "react";
import { fullFmt } from "@/components/booking/format";
import type { OrderListItem } from "@/server/orders/order-list-types";

export function MobileTicketPreview({ showTitle, startsAt, venue, orderNumber, items }: { showTitle: string; startsAt: string; venue: string; orderNumber: string; items: OrderListItem["items"] }) {
  const [index, setIndex] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const tickets = items.filter(item => Boolean(item.ticketNumber) && (item.ticketStatus === "ISSUED" || item.ticketStatus === "USED"));
  const current = Math.max(0, Math.min(index, tickets.length - 1));
  const ticket = tickets[current];
  return <section aria-label="모바일 티켓" className="mx-auto my-4 grid w-full max-w-md gap-3">
    <div className="overflow-hidden rounded-lg border border-rule bg-paper">
      <div className="bg-[#292824] px-6 py-7 text-white">
        <p className="text-[0.625rem] font-semibold tracking-[0.2em] text-[#d4c3a0]">MUSICAL · MOBILE TICKET</p>
        <p className="mt-3 font-serif text-4xl tracking-[0.2em]">NAZIR</p>
        <p className="mt-1 text-sm text-[#eee8dc]">{showTitle}</p>
      </div>
      <div className="grid gap-3 px-5 py-5">
        <p className="font-semibold">{fullFmt.format(new Date(startsAt))}</p>
        <p className="text-sm text-char-2">{venue}</p>
        <div className="border-t border-rule pt-3">
          <p className="text-xs font-semibold tracking-wider text-char-3">선택 좌석 · {tickets.length}매</p>
          {tickets.length ? <p className="mt-1 break-words text-xl font-bold">{tickets.map(item => item.label).join(" · ")}</p> : <p className="mt-2 text-sm text-char-2">확인 가능한 유효 티켓이 없습니다.</p>}
        </div>
      </div>
      <div className="border-t border-dashed border-rule px-5 py-4 text-center">
        <p className="text-xs text-char-3">예매 번호</p>
        <p className="mt-1 text-lg font-bold tracking-wide tabular-nums">{orderNumber}</p>
      </div>
    </div>
    {ticket && <>
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(v => !v)} className="min-h-12 rounded-[0.25rem] bg-btn px-4 font-semibold text-white hover:bg-btn-hover">{expanded ? "모바일 티켓 닫기" : "모바일 티켓 보기"}</button>
      {expanded && <div className="grid gap-3 rounded-lg border border-rule p-5" aria-label="좌석별 티켓">
        <div className="flex items-center justify-between gap-3"><p className="text-xs font-semibold text-char-3">SEAT NUMBER</p><span className="rounded-sm border border-rule px-2 py-1 text-xs font-medium">{ticket.ticketStatus === "USED" ? "사용 완료" : "발권 완료"}</span></div>
        <p className="text-3xl font-bold tracking-tight">{ticket.label}</p>
        <p className="text-sm text-char-2">티켓 번호 {ticket.ticketNumber}</p>
        <p className="border-t border-rule pt-3 text-sm leading-relaxed text-char-2">입장 검증 기능 준비 중 · 현재 화면은 입장용 QR이 아닌 예매 확인용입니다.</p>
        {tickets.length > 1 && <div className="flex items-center justify-between gap-3">
          <button type="button" aria-label="이전 티켓" disabled={current===0} onClick={()=>setIndex(current-1)} className="min-h-11 min-w-11 rounded-full border border-rule disabled:opacity-30">‹</button>
          <p aria-live="polite" className="text-sm font-semibold tabular-nums">{current+1} / {tickets.length}</p>
          <button type="button" aria-label="다음 티켓" disabled={current===tickets.length-1} onClick={()=>setIndex(current+1)} className="min-h-11 min-w-11 rounded-full border border-rule disabled:opacity-30">›</button>
        </div>}
      </div>}
    </>}
    <p className="text-xs leading-relaxed text-char-3">실제 입장용 QR은 현장 입장 검증 기능과 함께 제공될 예정입니다.</p>
  </section>;
}
