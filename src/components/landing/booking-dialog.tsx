"use client";

import { useLayoutEffect, useRef } from "react";
import { SessionPicker } from "@/components/booking/session-picker";
import type { BookingSessionView } from "@/server/booking/session-types";
import { bookingButtonClass } from "./booking-cta";

export function BookingDialog({ sessions, size, dev, testData = false, floatingPrice, floatingPeriod }: { sessions: BookingSessionView[]; size: "lg" | "sm"; dev: boolean; testData?: boolean; floatingPrice?: string; floatingPeriod?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  // A native modal makes the rest of the document inert. Next can retain a hidden
  // route during client navigation; release the top layer before leaving it.
  useLayoutEffect(() => {
    const element = dialog.current;
    return () => { if (element?.open) element.close(); };
  }, []);
  return <>
    <button type="button" data-booking-state={dev ? "dev-preview" : "on-sale"} onClick={() => dialog.current?.showModal()} data-floating-booking={floatingPrice ? true : undefined} className={floatingPrice ? "flex min-h-[3.75rem] w-full items-center gap-3 rounded-lg bg-[#171717] px-4 py-2.5 font-bold text-white shadow-lg hover:bg-[#292929]" : bookingButtonClass(size) + " relative w-full bg-[#171717] text-white hover:bg-[#303030]"}>
      {floatingPrice && <span className="min-w-0 flex-1 text-left"><span className="block text-xs text-white/70">{floatingPeriod}</span><span className="block text-base font-semibold">{floatingPrice}</span></span>}<span className={floatingPrice ? "shrink-0 font-bold" : "px-5"}>예매하기</span><span aria-hidden className={size === "lg" ? "absolute right-3 sm:right-5" : "shrink-0"}>→</span>{(dev || testData) && <span className="text-xs">{dev ? "DEV" : "TEST"}</span>}
    </button>
    <dialog ref={dialog} aria-label="회차 선택" onClick={e => { if (e.target === e.currentTarget) { const r=e.currentTarget.getBoundingClientRect(); if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom) dialog.current?.close(); } }} className="theme-a fixed inset-x-0 top-auto bottom-0 m-0 max-h-[92dvh] w-full max-w-none overflow-y-auto rounded-t-xl bg-paper p-0 text-char backdrop:bg-black/50 sm:!inset-auto sm:!top-1/2 sm:!left-1/2 sm:!m-0 sm:!w-[calc(100%-2rem)] sm:!max-w-[42rem] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-lg">
      <div className="flex items-center justify-between border-b border-rule px-5 py-3">
        <h2 className="text-base font-bold">회차 선택</h2>
        <button type="button" aria-label="닫기" onClick={() => dialog.current?.close()} className="grid h-9 w-9 place-items-center text-2xl">×</button>
      </div>
      <div className="p-4 sm:p-6"><SessionPicker sessions={sessions} dev={dev} showTitle="뮤지컬 나지르" compact onBeforeNavigate={() => dialog.current?.close()} /></div>
    </dialog>
  </>;
}
