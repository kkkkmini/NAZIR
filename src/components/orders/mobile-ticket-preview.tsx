"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { OrderListItem } from "@/server/orders/order-list-types";
import { displayTickets, firstTicketIndex, mobileSeat, mobileTicketNumber } from "./customer-order-model";
import { OrderPageHeader } from "./order-page-header";
import { drawTicket, loadTicketArtwork, ticketSchedule } from "./mobile-ticket-artwork";
import { NAZIR_AGE_RATING } from "@/shared/launch-policy";
import { VenueLinks } from "@/components/landing/venue-links";
import { venueParking } from "@/content/venue";

function Icon({kind}:{kind:"back"|"next"|"download"|"share"}){
  const path={back:"m15 5-7 7 7 7",next:"m9 5 7 7-7 7",download:"M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4",share:"M12 15V3m-5 5 5-5 5 5M5 12v8h14v-8"}[kind];
  return <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.65"><path d={path} strokeLinecap="round" strokeLinejoin="round"/></svg>;
}

type Props={ startsAt:string;runtimeMinutes:number;venue:string;address:string;orderNumber:string;items:OrderListItem["items"];originalItems:OrderListItem["items"];backHref:string;detailHref:string;canceledCount?:number };
export function MobileTicketPreview({startsAt,runtimeMinutes,venue,address,orderNumber,items,originalItems,backHref,detailHref,canceledCount=0}:Props){
  const tickets=displayTickets(items);
  const [selectedId,setSelectedId]=useState(()=>tickets[firstTicketIndex(tickets)]?.seatId);
  const found=tickets.findIndex(t=>t.seatId===selectedId),current=found>=0?found:firstTicketIndex(tickets),ticket=tickets[current];
  const seat=mobileSeat(ticket?.label??"");
  const used=ticket?.ticketStatus==="USED";
  const reference=ticket?mobileTicketNumber(orderNumber,originalItems,ticket):"";
  const canvas=useRef<HTMLCanvasElement>(null),touch=useRef<{x:number;y:number}|null>(null),selectedTab=useRef<HTMLButtonElement>(null);
  const [assets,setAssets]=useState<Awaited<ReturnType<typeof loadTicketArtwork>>|null>(null);
  const [message,setMessage]=useState("");
  const [readyId,setReadyId]=useState("");
  const [assetError,setAssetError]=useState(false);
  const renderId=[ticket?.seatId,reference,used,current,tickets.length,startsAt,runtimeMinutes,venue,address,seat.code].join("|");
  useEffect(()=>{let active=true;loadTicketArtwork().then(a=>{if(active)setAssets(a);}).catch(()=>{if(active)setAssetError(true);});return()=>{active=false;};},[]);
  useEffect(()=>{
    if(!canvas.current||!assets||!ticket)return;
    const frame=requestAnimationFrame(()=>{
      if(!canvas.current)return;
      try{
        drawTicket(canvas.current,assets,{startsAt,runtimeMinutes,venue,address,row:seat.row,number:seat.number,code:seat.code,index:current,total:tickets.length,reference,used});
        setReadyId(renderId);
      }catch{setAssetError(true);}
    });
    return()=>cancelAnimationFrame(frame);
  },[assets,renderId,startsAt,runtimeMinutes,venue,address,seat.row,seat.number,seat.code,current,tickets.length,reference,used,ticket]);
  useEffect(()=>{const t=selectedTab.current,s=t?.parentElement;if(!t||!s)return;const a=t.getBoundingClientRect(),b=s.getBoundingClientRect();if(a.left<b.left)s.scrollLeft+=a.left-b.left;else if(a.right>b.right)s.scrollLeft+=a.right-b.right;},[current]);
  const ready=Boolean(ticket&&assets&&!assetError&&readyId===renderId);
  const pick=(i:number)=>{if(tickets[i]){setSelectedId(tickets[i].seatId);setMessage("");}};
  const move=(d:number)=>pick(current+d);
  function file(){if(!ready||!canvas.current)throw new Error("Ticket not ready");const encoded=canvas.current.toDataURL("image/png").split(",")[1];return new File([Uint8Array.from(atob(encoded),v=>v.charCodeAt(0))],"NAZIR-"+reference+".png",{type:"image/png"});}
  function save(){try{const f=file(),url=URL.createObjectURL(f),a=document.createElement("a");a.href=url;a.download=f.name;document.body.append(a);a.click();a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),30000);setMessage("이미지 저장을 요청했습니다.");}catch{setMessage("이미지를 저장하지 못했습니다. 다시 시도해 주세요.");}}
  async function share(){try{const f=file();if(!navigator.canShare?.({files:[f]})){setMessage("이 브라우저에서는 이미지 저장 후 직접 공유해 주세요.");return;}await navigator.share({files:[f]});setMessage("");}catch(e){if(!(e instanceof Error&&e.name==="AbortError"))setMessage("이미지 저장 후 직접 공유해 주세요.");}}
  const actionClass="grid size-11 place-items-center rounded-sm hover:bg-wash focus-visible:outline-2 disabled:opacity-30";
  const actions=<div className="flex justify-end"><button type="button" aria-label="이미지 저장" title="이미지 저장" className={actionClass} disabled={!ready} onClick={save}><Icon kind="download"/></button><button type="button" aria-label="이미지 공유" title="이미지 공유" className={actionClass} disabled={!ready} onClick={share}><Icon kind="share"/></button></div>;
  const schedule=ticketSchedule({startsAt,runtimeMinutes});
  return <>
    <OrderPageHeader title="모바일 티켓" backHref={backHref} actions={actions}/>
    <main className="mx-auto w-full max-w-[24.375rem] px-3.5 py-4">
      {!ticket?<p role="status" className="py-6 text-sm text-char-2">확인 가능한 발권 티켓이 없습니다.</p>:<>
        <article aria-label={seat.code+" 티켓"} className="relative overflow-hidden rounded-[13px] bg-[#141414] text-white shadow-[0_5px_18px_#00000013]">
          <div className={ready?"sr-only":"grid gap-3 p-5"} aria-live="polite"><strong>뮤지컬 나지르 · {current+1}/{tickets.length}</strong><span>{schedule.date} · {schedule.time}</span><span>{venue} · {address}</span><span>{NAZIR_AGE_RATING}</span><span>FLOOR 3F · ROW {seat.row} · SEAT {seat.number}</span><span>{used?"사용 완료":"예시 QR · 입장 불가"}</span><span>티켓 번호 {reference}</span>{assetError&&<span>티켓 이미지를 불러오지 못했습니다. 새로고침해 주세요.</span>}</div>
          <canvas ref={canvas} aria-hidden="true" width={1020} height={1650} className={(ready?"block":"hidden")+" h-auto w-full touch-pan-y"} onTouchStart={e=>{const t=e.touches[0];touch.current=t?{x:t.clientX,y:t.clientY}:null;}} onTouchCancel={()=>{touch.current=null;}} onTouchEnd={e=>{const t=e.changedTouches[0],s=touch.current;touch.current=null;if(!t||!s)return;const dx=t.clientX-s.x,dy=t.clientY-s.y;if(Math.abs(dx)>45&&Math.abs(dx)>Math.abs(dy)*1.5)move(dx<0?1:-1);}}/>
        </article>
        {tickets.length>1&&<nav aria-label="좌석별 티켓 전환" className="mt-3 grid grid-cols-[32px_minmax(0,1fr)_32px] items-center gap-2.5">
          <button type="button" aria-label="이전 티켓" disabled={current===0} onClick={()=>move(-1)} className="grid min-h-11 place-items-center disabled:opacity-25"><Icon kind="back"/></button>
          <div className="flex min-w-0 gap-2.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">{tickets.map((t,i)=><button key={t.seatId} ref={current===i?selectedTab:undefined} type="button" aria-current={current===i?"true":undefined} onClick={()=>pick(i)} className={"min-h-11 min-w-12 flex-1 shrink-0 border-b-2 py-2 text-sm tabular-nums "+(current===i?"border-char font-bold text-char":"border-neutral-300 text-char-3")}>{mobileSeat(t.label).code}</button>)}</div>
          <button type="button" aria-label="다음 티켓" disabled={current===tickets.length-1} onClick={()=>move(1)} className="grid min-h-11 place-items-center disabled:opacity-25"><Icon kind="next"/></button>
        </nav>}
        <section aria-label="공연장 찾아오시는 길" className="mt-5 rounded-lg border border-rule p-4">
          <h2 className="text-sm font-bold">찾아오시는 길</h2>
          <p className="mt-2 text-sm font-semibold">{venue}</p>
          <p className="mt-1 text-xs leading-relaxed text-char-2">{address}</p>
          <VenueLinks name={venue} address={address}/>
          <p className="mt-3 text-xs leading-relaxed text-char-2">{venueParking}</p>
        </section>
      </>}
      {canceledCount>0&&<p className="mt-3 text-center text-xs text-char-3">취소된 티켓 {canceledCount}매는 예매 상세에서 확인할 수 있습니다.</p>}
      <Link href={detailHref} className="mx-auto flex min-h-11 w-fit items-center gap-2 text-xs font-medium text-char-2">예매 상세 보기 <span aria-hidden>›</span></Link>
      <p role="status" className="text-center text-xs text-char-3">{message}</p>
    </main>
  </>;
}
