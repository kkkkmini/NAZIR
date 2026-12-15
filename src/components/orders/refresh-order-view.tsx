"use client";
import { useTransition } from "react";
import { useRouter } from "next/navigation";

export function RefreshOrderView({icon=false}:{icon?:boolean}){
  const router=useRouter();
  const [pending,startTransition]=useTransition();
  return <button type="button" disabled={pending} aria-label={pending?"조회 중":"새로고침"} aria-busy={pending} onClick={()=>startTransition(()=>router.refresh())} className={icon?"grid size-11 place-items-center rounded-sm text-char hover:bg-wash disabled:opacity-50":"min-h-11 px-2 text-sm text-char-2 underline underline-offset-4 disabled:opacity-50"}>{icon?<svg aria-hidden="true" className={"size-5 "+(pending?"motion-safe:animate-spin":"")} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M20 11a8 8 0 1 0-2.1 6M20 4v7h-7" strokeLinecap="round" strokeLinejoin="round"/></svg>:pending?"조회 중…":"새로 조회"}</button>;
}
