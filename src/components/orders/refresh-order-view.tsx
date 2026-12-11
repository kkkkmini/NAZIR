"use client";
import { useTransition } from "react";
import { useRouter } from "next/navigation";

export function RefreshOrderView(){
  const router=useRouter();
  const [pending,startTransition]=useTransition();
  return <button type="button" disabled={pending} aria-busy={pending} onClick={()=>startTransition(()=>router.refresh())} className="min-h-11 px-2 text-sm text-char-2 underline underline-offset-4 disabled:opacity-50">{pending?"조회 중…":"새로 조회"}</button>;
}
