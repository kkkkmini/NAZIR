"use client";
import { useEffect, useState } from "react";
import { classifyReferrer, classifyTouch, MARKETING_RETENTION_END, MARKETING_NOTICE, MARKETING_PREFERENCE, MARKETING_TRANSFER_NOTICE, MARKETING_VERSION } from "@/shared/marketing";

type Choice = "accepted" | "declined";
function readChoice(): Choice | null {
  try {
    const s=JSON.parse(localStorage.getItem(MARKETING_PREFERENCE)??"null");
    return s && s.until>Date.now() && (s.choice==="accepted"||s.choice==="declined") ? s.choice : null;
  } catch {return null;}
}
function saveChoice(choice:Choice) {
  try {localStorage.setItem(MARKETING_PREFERENCE,JSON.stringify({choice,until:Date.parse(MARKETING_RETENTION_END)}));} catch {/* optional preference */}
}
function currentTouch() {
  const q=new URLSearchParams(location.search);
  const referrer=classifyReferrer(document.referrer,location.origin);
  // Keep "internal" explicit so the server can disregard internal navigation.
  const touch=classifyTouch({source:q.get("utm_source"),medium:q.get("utm_medium"),campaign:q.get("utm_campaign"),content:q.get("utm_content"),referrer});
  return touch??{referrer:"internal"};
}
async function send(action:string,body:Record<string,unknown>={}) {
  return fetch("/api/v1/marketing/visit",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action,...body}),credentials:"same-origin",cache:"no-store"});
}

export function MarketingConsent({enabled,settings=false}:{enabled:boolean;settings?:boolean}) {
  const [choice,setChoice]=useState<Choice|null>(null);
  const [ready,setReady]=useState(false);
  const [expired,setExpired]=useState(false);
  const [analytics,setAnalytics]=useState(false);
  const [overseas,setOverseas]=useState(false);
  const [age,setAge]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [expanded,setExpanded]=useState(false);
  useEffect(()=>{
    const initial=readChoice();
    queueMicrotask(()=>{setChoice(initial);setExpired(Date.now()>=Date.parse(MARKETING_RETENTION_END));setReady(true);});
    if (enabled && Date.now()<Date.parse(MARKETING_RETENTION_END) && !settings && initial==="accepted") {
      void send("visit",{touch:currentTouch()}).then(r=>{
        if (r.status===409) {try{localStorage.removeItem(MARKETING_PREFERENCE);}catch{} setChoice(null);}
      }).catch(()=>{});
    }
  },[enabled,settings]);
  async function decide(next:Choice) {
    setBusy(true);setError("");
    try {
      const response=next==="accepted"
        ? await send("consent",{version:MARKETING_VERSION,analytics,overseas,ageEligible:age,touch:currentTouch()})
        : await send("withdraw");
      if (!response.ok) throw new Error();
      saveChoice(next);setChoice(next);setExpanded(false);setAnalytics(false);setOverseas(false);setAge(false);
    } catch {setError("설정을 저장하지 못했어요. 예매는 그대로 이용할 수 있습니다. 잠시 후 다시 시도해 주세요.");}
    finally {setBusy(false);}
  }
  const active=enabled&&!expired;
  if (!ready || (!active&&!settings)) return null;
  if (!settings && choice) return null;
  return <aside className="mx-auto my-3 max-w-[64rem] rounded-lg border border-rule bg-paper p-3 text-sm text-char-2 sm:p-4" aria-label="선택적 방문 분석">
    <p className="font-semibold text-char">나지르가 더 많은 관객을 만날 수 있도록</p>
    <p className="mt-1">어떤 홍보가 도움이 되었는지 알아보는 데 동의해 주세요. 선택 사항이며 예매에는 영향이 없어요.</p>
    {settings&&choice==="accepted"&&<p className="mt-2">현재 이 브라우저에서 분석에 동의한 상태입니다.</p>}
    {settings&&choice==="declined"&&<p className="mt-2">현재 이 브라우저에서 분석을 거부한 상태입니다.</p>}
    {active && (!choice||expanded) && <details className="mt-2" open={settings||undefined}>
      <summary className="cursor-pointer font-medium underline underline-offset-2">수집 정보와 동의 내용 확인</summary>
      <p className="mt-2 leading-relaxed">{MARKETING_NOTICE}</p>
      <p className="mt-2 leading-relaxed">{MARKETING_TRANSFER_NOTICE}</p>
      <div className="mt-3 grid gap-2">
        <label className="flex gap-2"><input type="checkbox" checked={analytics} onChange={e=>setAnalytics(e.target.checked)}/> (선택) 방문 분석 정보 수집·이용 동의</label>
        <label className="flex gap-2"><input type="checkbox" checked={overseas} onChange={e=>setOverseas(e.target.checked)}/> (선택) 분석 정보 국외 이전 동의</label>
        <label className="flex gap-2"><input type="checkbox" checked={age} onChange={e=>setAge(e.target.checked)}/> 만 14세 이상입니다.</label>
      </div>
      <button type="button" disabled={busy||!analytics||!overseas||!age} onClick={()=>void decide("accepted")} className="mt-3 rounded border border-char bg-char px-3 py-2 font-medium text-paper disabled:opacity-40">동의하고 돕기</button>
    </details>}
    <div className="mt-3 flex flex-wrap items-center gap-3">
      <button type="button" disabled={busy} onClick={()=>void decide("declined")} className="rounded border border-rule px-3 py-2 font-medium text-char">{settings?"분석 거부 및 기록 삭제":"동의하지 않기"}</button>
      {settings&&active&&choice&&!expanded&&<button type="button" onClick={()=>setExpanded(true)} className="underline">동의 설정 변경</button>}
      {!settings&&<a href="/privacy" className="underline">개인정보처리방침</a>}
    </div>
    {!active&&settings&&<p className="mt-2">현재 새로운 분석 데이터의 수집은 중지되어 있습니다.</p>}
    {error&&<p role="status" className="mt-2 text-sm">{error}</p>}
  </aside>;
}
