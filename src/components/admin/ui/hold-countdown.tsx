"use client";
import { useEffect } from "react";
import { useServerCountdown,formatMmSs } from "@/components/order/use-server-countdown";
export function HoldCountdown({expiresAt,serverNow,onExpired}:{expiresAt:string;serverNow:string;onExpired:()=>void}){
 const remaining=useServerCountdown(expiresAt,serverNow);
 useEffect(()=>{if(remaining===0)onExpired();},[remaining,onExpired]);
 return <strong className="mono">{remaining===null?"—":remaining===0?"점유 시간 종료 · 상태 확인 중":formatMmSs(remaining)}</strong>;
}
