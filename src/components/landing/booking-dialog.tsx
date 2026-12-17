"use client";

import { useRef } from "react";
import { SessionPicker } from "@/components/booking/session-picker";
import type { BookingSessionView } from "@/server/booking/session-types";
import { bookingButtonClass } from "./booking-cta";

export function BookingDialog({ sessions, size, dev, testData = false }: { sessions: BookingSessionView[]; size: "lg" | "sm"; dev: boolean; testData?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return <>
    <button type="button" data-booking-state={dev ? "dev-preview" : "on-sale"} onClick={() => dialog.current?.showModal()} className={bookingButtonClass(size) + " relative bg-[#171717] text-white hover:bg-[#303030]"}>
      예매하기 <span aria-hidden className={size === "lg" ? "absolute right-5" : "ml-2"}>→</span>{(dev || testData) && <span className="text-xs">{dev ? "DEV" : "TEST"}</span>}
    </button>
    <dialog ref={dialog} aria-label="회차 선택" onClick={e => { if (e.target === e.currentTarget) dialog.current?.close(); }} className="theme-a fixed inset-x-0 top-auto bottom-0 m-0 max-h-[92dvh] w-full max-w-none overflow-y-auto rounded-t-xl bg-paper p-0 text-char backdrop:bg-black/50 sm:inset-0 sm:m-auto sm:w-[min(42rem,calc(100%-2rem))] sm:rounded-lg">
      <div className="flex items-center justify-between border-b border-rule px-5 py-3">
        <h2 className="text-base font-bold">회차 선택</h2>
        <button type="button" aria-label="닫기" onClick={() => dialog.current?.close()} className="grid h-9 w-9 place-items-center text-2xl">×</button>
      </div>
      <div className="p-4 sm:p-6"><SessionPicker sessions={sessions} dev={dev} showTitle="뮤지컬 나지르" compact /></div>
    </dialog>
  </>;
}
