"use client";
import { createContext, useEffect } from "react";
import { usePathname } from "next/navigation";
import { channel, advance, stages } from "@/shared/kpi";
export const CountContext=createContext(false);
let active=false;
const key="nazir.kpi.v1";
export async function sendCount(fields:(string|number)[]){
  const response=await fetch("/api/kpi",{method:"POST",body:JSON.stringify(fields),headers:{"Content-Type":"application/json"},credentials:"same-origin",referrerPolicy:"no-referrer",keepalive:true,signal:AbortSignal.timeout(5000)});
  if(response.status!==204)throw Error("Count unavailable");
}
export function count(stage:string) {
  if(!active)return;
  try{
    const now=Date.now();
    const ua=navigator.userAgent;
    const device=/iPad|Tablet/i.test(ua)||(/Macintosh/.test(ua)&&navigator.maxTouchPoints>1)||(/Android/.test(ua)&&!/Mobile/.test(ua))?"tablet":/Mobile|iPhone|Android/.test(ua)?"mobile":"desktop";
    const tags=channel(location.search,document.referrer);
    let state=JSON.parse(sessionStorage.getItem(key)||"null");
    if(!state||now-state.last>1800000||now-state.first>86400000||
      (stage==="visit"&&location.search.includes("utm_")&&JSON.stringify(tags)!==JSON.stringify(state.tags))){
      state={tags,device,first:now,step:-1};
    }
    state.last=now;
    const events=stage==="start"?["visit","start"]:[stage];
    for(const e of events){
      const next=advance(state.step,e);
      if(next===state.step)continue;
      state.step=next;
      sessionStorage.setItem(key,JSON.stringify(state));
      void sendCount([Math.floor(state.first/3600000),state.tags.source,state.tags.campaign,state.tags.creative,state.device,stages[next]]).catch(()=>{});
    }
    sessionStorage.setItem(key,JSON.stringify(state));
  }catch{}
}
export function Counter({enabled}:{enabled:boolean}){
  const path=usePathname();
  useEffect(()=>{
    active=enabled;
    if(path==="/"||path==="/booking")count("visit");
    if(path==="/booking/seats")count("start");
    return ()=>{active=false;};
  },[path,enabled]);
  return null;
}
export function CountProvider({value,children}:{value:boolean;children:React.ReactNode}){
  return <CountContext.Provider value={value}>{children}</CountContext.Provider>;
}
