"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { formatWon } from "@/components/booking/format";
import { OrderSeatMap } from "@/components/seats/order-seat-map";
import { DEMO_REFUND_ITEMS, demoRefundQuote, type RefundProgress } from "./refund-preview-model";

const primary = "inline-flex min-h-12 items-center justify-center rounded-[0.25rem] bg-btn px-4 text-sm font-semibold text-white hover:bg-btn-hover disabled:opacity-40";
const secondary = "inline-flex min-h-11 items-center justify-center rounded-[0.25rem] border border-rule px-4 text-sm font-medium text-char hover:bg-wash";
const input = "min-h-12 w-full rounded-sm border border-rule bg-paper px-3 py-2 text-sm";
const reasons = ["개인 사정 및 일정 변경","예매 실수","회차 또는 좌석 변경을 위한 재예매","단순 변심","기타"];
const progressLabels: Record<RefundProgress,string> = {REQUESTED:"환불 접수 완료",PROCESSING:"환불 처리 중",COMPLETED:"환불 완료"};
type Stage = "detail" | "select" | "account" | "review" | "complete";

export function RefundPreview() {
  const [stage,setStage]=useState<Stage>("detail");
  const [selected,setSelected]=useState<string[]>([]);
  const [reason,setReason]=useState("");
  const [note,setNote]=useState("");
  const [bank,setBank]=useState("");
  const [account,setAccount]=useState("");
  const [holder,setHolder]=useState("");
  const [progress,setProgress]=useState<RefundProgress>("REQUESTED");
  const [error,setError]=useState("");
  const dialog=useRef<HTMLDialogElement>(null);
  const quote=demoRefundQuote(selected);
  const accountOK=bank==="테스트 은행" && /^0{6,20}$/.test(account.replace(/-/g,"")) && holder==="테스트";
  const index=["select","account","review"].indexOf(stage);
  function reset(){setStage("detail");setSelected([]);setReason("");setNote("");setBank("");setAccount("");setHolder("");setProgress("REQUESTED");setError("");}
  function nextAccount(){if(!accountOK){setError("검수용 은행, 0으로만 이루어진 계좌번호, 예금주 ‘테스트’를 입력해 주세요.");return;}setError("");setStage("review");}
  function complete(){dialog.current?.close();setNote("");setAccount("");setHolder("");setBank("");setReason("");setProgress("REQUESTED");setStage("complete");}
  return <div className="grid gap-6 text-char">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rule pb-4">
      <Link href="/orders" className="text-sm text-char-2 underline underline-offset-4">‹ 내 예매</Link>
      <button type="button" onClick={reset} className="text-xs text-char-3 underline underline-offset-4">처음부터 검수</button>
    </div>
    <p className="border-l-2 border-char bg-wash px-4 py-3 text-xs leading-relaxed text-char-2">디자인 검수 전용 · 모든 주문·금액·상태는 가상 데이터입니다. 실제 계좌나 개인정보를 입력하지 마세요. 서버 요청, 저장 및 환불 송금은 발생하지 않습니다.</p>
    {index>=0 && <ol aria-label="환불 신청 단계" className="grid grid-cols-3 gap-2">
      {["좌석 선택","환불 정보","최종 확인"].map((step,i)=><li key={step} aria-current={i===index?"step":undefined} className="grid gap-2 text-xs"><span className={`h-1 rounded-full ${i<=index?"bg-char":"bg-rule"}`}/><span className={i===index?"font-bold":"text-char-3"}>0{i+1} {step}</span></li>)}
    </ol>}
    {stage==="detail" && <>
      <div><p className="text-sm font-semibold text-char-2">예매 확정</p><h1 className="mt-1 text-2xl font-bold">예매 상세</h1></div>
      <div className="overflow-hidden rounded-lg border border-rule">
        <div className="bg-[#292824] p-6 text-white"><p className="text-xs tracking-[0.2em] text-[#d4c3a0]">MUSICAL · MOBILE TICKET</p><p className="mt-2 font-serif text-4xl tracking-[0.2em]">NAZIR</p></div>
        <div className="grid gap-3 p-5"><p className="font-bold">2027.02.12 (금) 16:00</p><p className="text-sm text-char-2">루미나아트홀</p><OrderSeatMap items={DEMO_REFUND_ITEMS}/><p className="font-medium">{DEMO_REFUND_ITEMS.map(i=>i.label).join(" · ")}</p><div className="flex justify-between border-t border-rule pt-3"><span>예매 금액 · 3석</span><strong>{formatWon(120000)}</strong></div></div>
      </div>
      <button type="button" className={secondary} onClick={()=>setStage("select")}>취소 및 환불 신청</button>
    </>}
    {stage==="select" && <>
      <div><h1 className="text-2xl font-bold">취소할 좌석을 선택해 주세요.</h1><p className="mt-2 text-sm text-char-2">선택한 티켓만 취소되며 나머지 티켓은 유지됩니다.</p></div>
      <div className="grid gap-2 rounded border border-rule p-4">
        <p className="text-sm font-semibold">취소할 좌석 · {quote.selected.length}석</p>
        {quote.selected.length>0?<OrderSeatMap items={quote.selected} selected/>:<p className="text-sm text-char-3">아래에서 좌석을 선택하면 위치를 표시합니다.</p>}
        <p className="text-xs text-char-2">유지할 좌석: {quote.retained.map(i=>i.label).join(", ")||"없음"}</p>
      </div>
      <label className="flex min-h-11 items-center gap-3 border-b border-rule pb-3 text-sm font-semibold"><input type="checkbox" checked={selected.length===DEMO_REFUND_ITEMS.length} onChange={e=>setSelected(e.target.checked?DEMO_REFUND_ITEMS.map(i=>i.id):[])}/> 전체 선택</label>
      <div className="grid gap-2">{DEMO_REFUND_ITEMS.map(item=><label key={item.id} className={`flex min-h-14 cursor-pointer items-center gap-3 rounded border p-3 text-sm ${selected.includes(item.id)?"border-char bg-wash":"border-rule"}`}><input type="checkbox" checked={selected.includes(item.id)} onChange={e=>setSelected(old=>e.target.checked?[...old,item.id]:old.filter(id=>id!==item.id))}/><span className="font-semibold">{item.label}</span><span className="ml-auto tabular-nums">{formatWon(item.paid)}</span></label>)}</div>
      <button type="button" disabled={!selected.length} className={primary} onClick={()=>setStage("account")}>{selected.length}석 취소 진행하기</button>
      <button type="button" className={secondary} onClick={()=>setStage("detail")}>이전</button>
    </>}
    {stage==="account" && <>
      <div><h1 className="text-2xl font-bold">환불 정보를 입력해 주세요.</h1><p className="mt-2 text-sm text-char-2">취소 좌석: {quote.selected.map(i=>i.label).join(", ")}</p></div>
      <div className="grid gap-2"><label htmlFor="demo-reason" className="text-sm font-semibold">취소 사유 (선택)</label><select id="demo-reason" value={reason} onChange={e=>setReason(e.target.value)} className={input}><option value="">선택 안 함</option>{reasons.map(r=><option key={r}>{r}</option>)}</select>
      <label htmlFor="demo-note" className="mt-2 text-sm font-semibold">상세 내용 (선택)</label><textarea id="demo-note" value={note} maxLength={300} onChange={e=>setNote(e.target.value)} rows={3} className={input} placeholder="검수용 문구만 입력해 주세요."/></div>
      <fieldset className="grid gap-2 border-t border-rule pt-4"><legend className="sr-only">환불받을 계좌</legend><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-bold">환불받을 계좌</h2><button type="button" className="text-xs underline underline-offset-4" onClick={()=>{setBank("테스트 은행");setAccount("000-0000-0000");setHolder("테스트");setError("");}}>가상 정보 채우기</button></div>
      <label htmlFor="demo-bank" className="text-sm">은행</label><select id="demo-bank" value={bank} onChange={e=>setBank(e.target.value)} className={input}><option value="">은행 선택</option><option>테스트 은행</option></select>
      <label htmlFor="demo-account" className="text-sm">계좌번호</label><input id="demo-account" value={account} onChange={e=>setAccount(e.target.value)} inputMode="numeric" autoComplete="off" maxLength={24} className={input} placeholder="000-0000-0000"/>
      <label htmlFor="demo-holder" className="text-sm">예금주</label><input id="demo-holder" value={holder} onChange={e=>setHolder(e.target.value)} autoComplete="off" maxLength={20} className={input} placeholder="테스트"/>
      </fieldset>
      {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
      <button type="button" className={primary} onClick={nextAccount}>환불 금액 확인</button><button type="button" className={secondary} onClick={()=>setStage("select")}>이전</button>
    </>}
    {stage==="review" && <>
      <h1 className="text-2xl font-bold">환불 내용을 확인해 주세요.</h1>
      <div className="grid gap-3 rounded border border-rule p-4">
        <p className="font-semibold">{quote.selected.map(i=>i.label).join(" · ")}</p>
        <p className="text-xs text-char-3">가상 견적 · 0% 수수료 예시이며 실제 정책이 아닙니다.</p>
        {quote.selected.map(i=><div key={i.id} className="flex justify-between gap-2 text-sm"><span>{i.label} · 수수료 {i.feeRate}%</span><span>{formatWon(i.paid)}</span></div>)}
        <dl className="grid gap-2 border-y border-rule py-3 text-sm"><div className="flex justify-between"><dt>실제 결제 금액 (예시)</dt><dd>{formatWon(quote.paid)}</dd></div><div className="flex justify-between"><dt>취소 수수료</dt><dd>−{formatWon(quote.fee)}</dd></div></dl>
        <div className="flex items-center justify-between gap-2"><span className="text-sm">환불 예정 금액</span><strong className="text-2xl tabular-nums">{formatWon(quote.refund)}</strong></div>
      </div>
      <div className="grid gap-2 border-y border-rule py-3 text-sm"><h2 className="font-semibold">환불 계좌</h2><p>{bank} · •••• {account.replace(/-/g,"").slice(-4)} · {holder}</p><button type="button" className="justify-self-start text-xs underline" onClick={()=>setStage("account")}>계좌 수정</button></div>
      <p className="bg-wash px-4 py-3 text-sm leading-relaxed">취소가 확정되면 해당 티켓은 무효화되며 좌석은 반환됩니다. 취소를 되돌릴 수 없습니다. 환불금은 접수 후 3영업일 이내 처리하는 운영 목표입니다.</p>
      <button type="button" className={primary} onClick={()=>dialog.current?.showModal()}>취소 및 환불 신청</button><button type="button" className={secondary} onClick={()=>setStage("account")}>이전</button>
      <dialog ref={dialog} aria-labelledby="refund-final-title" className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-md rounded-lg border border-rule bg-paper p-6 text-char backdrop:bg-black/45">
        <div className="grid gap-4"><h2 id="refund-final-title" className="text-xl font-bold">정말 {quote.selected.length}석을 취소할까요?</h2><p className="text-sm leading-relaxed text-char-2">선택한 좌석은 취소 후 복구할 수 없습니다. 환불 예정 금액은 {formatWon(quote.refund)}입니다. 이 검수에서는 실제 취소가 발생하지 않습니다.</p><button type="button" className="min-h-12 rounded bg-[#9b302d] px-4 text-sm font-semibold text-white" onClick={complete}>취소 확정 (시안)</button><button type="button" className={secondary} onClick={()=>dialog.current?.close()}>돌아가기</button></div>
      </dialog>
    </>}
    {stage==="complete" && <>
      <div className="grid justify-items-center gap-2 py-4 text-center"><span aria-hidden className="grid h-12 w-12 place-items-center rounded-full border border-char text-xl">✓</span><h1 className="text-2xl font-bold">취소가 완료되었습니다.</h1><p className="text-sm text-char-2">가상 환불 요청이 접수되었습니다.</p></div>
      <div className="grid gap-3 rounded border border-rule p-5"><p className="text-sm text-char-2">{progress==="COMPLETED"?"환불 완료 금액":"환불 예정 금액"}</p><strong className="text-3xl tabular-nums">{formatWon(quote.refund)}</strong><p className="border-t border-rule pt-3 text-sm">취소된 좌석: {quote.selected.map(i=>i.label).join(", ")}</p><p className="text-sm">남은 유효 좌석: {quote.retained.map(i=>i.label).join(", ")||"없음"}</p></div>
      <div className="grid gap-4 rounded border border-rule p-4"><h2 className="font-bold">환불 진행 상황</h2><p className="text-sm font-semibold">{progressLabels[progress]}{progress==="COMPLETED"&&quote.retained.length>0?" · 부분 환불":""}</p><ol className="grid gap-3 text-sm">{["REQUESTED","PROCESSING","COMPLETED"].map((p,i)=><li key={p} className="flex items-center gap-3"><span className={`grid h-6 w-6 place-items-center rounded-full border text-xs ${i<=["REQUESTED","PROCESSING","COMPLETED"].indexOf(progress)?"border-char bg-char text-white":"border-rule text-char-3"}`}>{i<=["REQUESTED","PROCESSING","COMPLETED"].indexOf(progress)?"✓":i+1}</span>{progressLabels[p as RefundProgress]}</li>)}</ol><p className="text-xs text-char-2">좌석 취소와 송금 완료는 별도 상태입니다.</p></div>
      <section aria-label="좌석별 티켓" className="grid gap-2"><h2 className="font-bold">모바일 티켓</h2>{DEMO_REFUND_ITEMS.map(i=><div key={i.id} className="flex items-center justify-between rounded border border-rule p-3 text-sm"><strong>{i.label}</strong><span className={selected.includes(i.id)?"text-char-3 line-through":"font-medium"}>{selected.includes(i.id)?"취소 · 사용 불가":"발권 유지"}</span></div>)}</section>
      <label htmlFor="demo-status" className="text-xs text-char-3">검수용 상태 전환</label><select id="demo-status" value={progress} onChange={e=>setProgress(e.target.value as RefundProgress)} className={input}>{Object.entries(progressLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select>
      <button type="button" className={primary} onClick={reset}>처음부터 검수하기</button>
    </>}
  </div>;
}
