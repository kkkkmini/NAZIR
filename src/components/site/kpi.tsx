"use client";
import {useEffect} from "react";
import {usePathname,useSearchParams} from "next/navigation";
import {channel,advance,stages,valid,type CountFields,type Stage,type Tags} from "@/shared/kpi";
import {MARKETING_RETENTION_END} from "@/shared/marketing";

let enabled=false;
const key="nazir.kpi.v1";
type State={tags:Tags;device:CountFields[4];first:number;last:number;step:number};
function optedOut(){
  return navigator.doNotTrack==="1"||(navigator as Navigator & {globalPrivacyControl?:boolean}).globalPrivacyControl===true;
}
function readState():State|null{
  try {
    const s=JSON.parse(sessionStorage.getItem(key)||"null");
    if(!s||!Number.isFinite(s.first)||!Number.isFinite(s.last)||!Number.isInteger(s.step)||s.step<-1||s.step>3||
      !valid([Math.floor(s.first/3600000),s.tags?.source,s.tags?.campaign,s.tags?.creative,s.device,"visit"]))return null;
    return s;
  }catch{return null;}
}
export async function sendCount(fields:CountFields){
  await fetch("/api/kpi",{method:"POST",body:JSON.stringify(fields),headers:{"Content-Type":"application/json"},credentials:"omit",referrerPolicy:"no-referrer",keepalive:true,cache:"no-store",signal:AbortSignal.timeout(5000)});
}
export function count(stage:Stage){
  // Never block a user's booking on storage, network or analytics failure.
  if(!enabled)return;
  try{
    const now=Date.now();
    if(optedOut()||now>=Date.parse(MARKETING_RETENTION_END))return;
    const ua=navigator.userAgent;
    const device=/iPad|Tablet/i.test(ua)||(/Macintosh/.test(ua)&&navigator.maxTouchPoints>1)||(/Android/.test(ua)&&!/Mobile/.test(ua))?"tablet":/Mobile|iPhone|Android/i.test(ua)?"mobile":"desktop";
    const tags=channel(location.search,document.referrer);
    let state=readState();
    if(!state||now-state.last>1800000||now-state.first>=86400000||
      (stage==="visit"&&location.search.includes("utm_")&&JSON.stringify(tags)!==JSON.stringify(state.tags))){
      state={tags,device,first:now,last:now,step:-1};
    }
    state.last=now;
    const events:Stage[]=stage==="start"?["visit","start"]:[stage];
    for(const e of events){
      const next=advance(state.step,e);
      if(next===state.step)continue;
      state.step=next;
      sessionStorage.setItem(key,JSON.stringify(state));
      // A lost delivery may undercount. Never replay and double-count an ambiguous result.
      void sendCount([Math.floor(state.first/3600000),state.tags.source,state.tags.campaign,state.tags.creative,state.device,stages[next]]).catch(()=>{});
    }
    sessionStorage.setItem(key,JSON.stringify(state));
  }catch{/* analytics must not interfere with booking */}
}
export function Counter({active}:{active:boolean}){
  const path=usePathname(),query=useSearchParams();
  useEffect(()=>{enabled=active;return ()=>{enabled=false;};},[active]);
  useEffect(()=>{
    if(!active||location.hostname!=="nazirticket.com")return;
    if(path==="/"||path==="/booking")count("visit");
    if(path==="/booking/seats")count("start");
  },[path,query,active]);
  return null;
}
