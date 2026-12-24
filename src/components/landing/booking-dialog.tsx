"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { dayKeyFmt, timeFmt, weekdayFmt, monthDayFmt } from "@/components/booking/format";
import { STATE_LABEL } from "@/components/booking/session-labels";
import { saveSelectedSessionId } from "@/components/booking/selected-session";
import { nazir } from "@/content/nazir";

const month = new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",year:"numeric",month:"long"});
const choiceKey = "nz:ticket-choice";
import type { BookingSessionView } from "@/server/booking/session-types";
import { bookingButtonClass } from "./booking-cta";

export function BookingDialog({ sessions, size, dev, testData = false, floatingPrice, floatingPeriod, earlyBird = false }: { sessions: BookingSessionView[]; size: "lg" | "sm"; dev: boolean; testData?: boolean; floatingPrice?: string; floatingPeriod?: string; earlyBird?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const drag = useRef<{y:number;t:number}|null>(null);
  const [id,setId] = useState("");
  const [pull,setPull] = useState(0);
  const [leaving,setLeaving] = useState(false);
  const router=useRouter();
  const days=new Map<string,BookingSessionView[]>();
  for (const s of [...sessions].sort((a,b)=>Date.parse(a.startsAt)-Date.parse(b.startsAt))) {
    const key=dayKeyFmt.format(new Date(s.startsAt));
    days.set(key,[...(days.get(key)??[]),s]);
  }
  const selected=sessions.find(s=>s.id===id && s.sellable);
  const date=selected && new Date(selected.startsAt);
  useLayoutEffect(()=>{
    const el=dialog.current;
    return ()=>{if(el?.open) el.close();};
  },[]);
  function open(){
    try{setId(sessionStorage.getItem(choiceKey)??"");}catch{}
    window.dispatchEvent(new Event("nz:booking"));
    setPull(0);
    setLeaving(false);
    dialog.current?.showModal();
    router.prefetch("/booking/seats");
  }
  function close(){
    const el=dialog.current;
    if(!el?.open || leaving) return;
    if(matchMedia("(prefers-reduced-motion: reduce)").matches){el.close();return;}
    setLeaving(true);
    const animation=el.animate([{opacity:1},{opacity:0,transform:"translateY(28px)"}],{duration:165,easing:"ease-in"});
    animation.onfinish=()=>{el.close();setLeaving(false);setPull(0);};
  }
  function next(){
    if(!selected || leaving) return;
    saveSelectedSessionId(selected.id);
    dialog.current?.close();
    router.push("/booking/seats?session="+encodeURIComponent(selected.id));
  }
  return <>
    <button type="button" data-booking-state={dev ? "dev-preview" : "on-sale"} onClick={open} data-floating-booking={floatingPrice ? true : undefined} className={floatingPrice ? "flex min-h-[3.75rem] w-full items-center gap-3 rounded-lg bg-[#171717] px-4 py-2.5 font-bold text-white shadow-lg hover:bg-[#292929]" : bookingButtonClass(size) + " relative w-full bg-[#171717] text-white hover:bg-[#303030]"}>
      {floatingPrice && <span className="min-w-0 flex-1 text-left"><span className={`block text-xs ${floatingPrice==="얼리버드 20,000원"?"text-[#d8b66c]":"text-white/70"}`}>{floatingPeriod}</span><span className="flex items-baseline gap-2">{floatingPrice==="얼리버드 20,000원"?<><span className="text-xs font-normal text-white/60 line-through">40,000원</span><span className="text-lg font-semibold">20,000원</span></>:<span className="text-base font-semibold">{floatingPrice}</span>}</span></span>}<span className={floatingPrice ? "shrink-0 font-bold" : "px-5"}>{earlyBird && !floatingPrice ? "얼리버드 예매하기" : "예매하기"}</span><span aria-hidden className={size === "lg" && !testData && !dev ? "absolute right-3 sm:right-5" : "shrink-0"}>→</span>{(dev || testData) && <span className="text-xs">{dev ? "DEV" : "TEST"}</span>}
    </button>
    <dialog ref={dialog} aria-label="회차 선택" className="theme-a nz-sheet"
      style={pull?{transform:"translateY("+pull+"px)",transition:"none"}:undefined}
      onCancel={e=>{e.preventDefault();close();}}
      onClick={e=>{
        if(e.target!==e.currentTarget) return;
        const r=e.currentTarget.getBoundingClientRect();
        if(e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom) close();
      }}>
      <div className="nz-grip" aria-hidden="true"
        onPointerDown={e=>{if(!e.isPrimary)return;drag.current={y:e.clientY,t:e.timeStamp};e.currentTarget.setPointerCapture(e.pointerId);}}
        onPointerMove={e=>{if(drag.current)setPull(Math.max(0,e.clientY-drag.current.y));}}
        onPointerUp={e=>{
          if(!drag.current)return;
          const dy=e.clientY-drag.current.y;
          if(dy>78 || (dy>28 && e.timeStamp-drag.current.t<170))close();
          else setPull(0);
          drag.current=null;
        }}
        onPointerCancel={()=>{drag.current=null;setPull(0);}}/>
      <header><span className="nz-wordmark" role="img" aria-label="나지르"/><button type="button" aria-label="닫기" onClick={close}>×</button></header>
      <h2 className="nazir-hero-copy">회차 선택</h2>
      <div className="nz-days">
        {[...days].map(([key,list],index)=>{
          const at=new Date(list[0].startsAt);
          return <div key={key}>
            {(!index || [...days.keys()][index-1].slice(0,7)!==key.slice(0,7)) && <h3>{month.format(at)}</h3>}
            <div className="nz-showday">
              <div className="nz-day" aria-hidden><b>{Number(key.slice(-2))}일</b>{weekdayFmt.format(at)}요일</div>
              <div>{list.map(s=>{
                const start=new Date(s.startsAt);
                const end=new Date(+start+(nazir.runtimeMinutes??110)*60000);
                const label=s.sellable?timeFmt.format(end)+" 종료 예정":STATE_LABEL[s.state];
                return <button key={s.id} type="button" disabled={!s.sellable} aria-pressed={selected?.id===s.id}
                    aria-label={monthDayFmt.format(start)+" "+weekdayFmt.format(start)+"요일 "+timeFmt.format(start)+" · "+label}
                    onClick={()=>{setId(s.id);try{sessionStorage.setItem(choiceKey,s.id);}catch{}}}>
                  <span><b>{timeFmt.format(start)}</b><small>{label}</small></span>

                </button>;
              })}</div>
            </div>
          </div>;
        })}
      </div>
      <footer><button type="button" disabled={!selected || leaving} onClick={next}>
        {date && <span>{monthDayFmt.format(date)} ({weekdayFmt.format(date)}) {timeFmt.format(date)}</span>}
        <b>좌석 선택 <span aria-hidden>→</span></b>
      </button></footer>
    </dialog>
  </>;
}
