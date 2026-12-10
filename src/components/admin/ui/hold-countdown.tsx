"use client";
import { useEffect, useRef } from "react";
import { useServerCountdown,formatMmSs } from "@/components/order/use-server-countdown";
export function HoldCountdown({expiresAt,serverNow,onExpired}:{expiresAt:string;serverNow:string;onExpired:()=>void}){
 const remaining=useServerCountdown(expiresAt,serverNow);
 const notified=useRef<string|null>(null);
 useEffect(()=>{if(remaining===0&&notified.current!==expiresAt){notified.current=expiresAt;onExpired();}},[remaining,expiresAt,onExpired]);
 return <strong className="mono">{remaining===null?"—":remaining===0?"점유 시간 종료 · 상태 확인 중":formatMmSs(remaining)}</strong>;
}
