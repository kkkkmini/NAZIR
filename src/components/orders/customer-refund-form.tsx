"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { formatWon, fullFmt } from "../booking/format";
import { apiPost, IdentityApiError } from "../identity/identity-api";
import { CustomerLoading } from "../site/customer-loading";

type Refund = { id: string; status: string; amount: number; fee?: number; original?: number; seatLabels: string[] };
type Overview = { seats: { id: string; label: string; price: number }[]; refunds: Refund[] };
type Quote = { total: number; fee: number; feeRate?: number; expiresAt: string; quoteToken: string };
const initialAccount = { bank: "", accountNumber: "", accountHolder: "", reason: "" };
const primary = "flex min-h-12 w-full items-center justify-center rounded-[0.25rem] bg-btn px-4 text-sm font-semibold text-white hover:bg-btn-hover disabled:cursor-not-allowed disabled:bg-wash disabled:text-char-3";
const input = "mt-1.5 block min-h-12 w-full rounded-[0.25rem] border border-rule bg-paper px-3 text-base focus:border-char focus:outline-none focus:ring-1 focus:ring-char";
const statuses: Record<string, string> = { REQUESTED: "환불 대기 중", VERIFYING: "환불 대기 중", COMPLETED: "환불 송금 완료" };
const banks = ["국민은행", "신한은행", "우리은행", "하나은행", "농협은행", "카카오뱅크", "토스뱅크", "케이뱅크", "기업은행", "SC제일은행", "수협은행", "우체국", "새마을금고", "신협", "부산은행", "경남은행", "광주은행", "전북은행", "제주은행", "iM뱅크", "산림조합", "기타"];
function Row({label, children}:{label:string;children:React.ReactNode}) {
  return <div className="flex items-start justify-between gap-4 border-b border-rule py-3 last:border-0"><dt className="min-w-0 break-words text-sm text-char-3">{label}</dt><dd className="min-w-0 break-words text-right text-sm font-semibold tabular-nums">{children}</dd></div>;
}

export function CustomerRefundForm({orderId, showTitle, startsAt, detailHref}:{orderId:string;showTitle:string;startsAt:string;detailHref:string}) {
  const router = useRouter();
  const path = "/orders/" + encodeURIComponent(orderId);
  const lock = useRef(false);
  const requestKey = useRef<string | null>(null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [reload, setReload] = useState(0);
  const [step, setStep] = useState<1|2|3>(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [account, setAccount] = useState(initialAccount);
  const [bankChoice, setBankChoice] = useState("");
  const [quote, setQuote] = useState<Quote|null>(null);
  const [accountConfirmed, setAccountConfirmed] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<Refund|null>(null);
  const [attempted, setAttempted] = useState(false);
  const title = step===1?"예매 취소":step===2?"환불 정보":"취소 확인";

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/v1"+path+"/refunds",{cache:"no-store",credentials:"same-origin",signal:controller.signal})
      .then(async response => {
        if (!response.ok) throw new Error(response.status===401?"예매에 사용한 카카오 계정으로 다시 로그인해 주세요.":"환불 정보를 불러오지 못했습니다.");
        return await response.json() as Overview;
      }).then(data=>{if(!controller.signal.aborted)setOverview({...data,seats:[...data.seats].sort((a,b)=>a.label.localeCompare(b.label,"ko",{numeric:true}))});})
      .catch(cause=>{if(!controller.signal.aborted)setError(cause instanceof Error?cause.message:"환불 정보를 확인하지 못했습니다.");});
    return ()=>controller.abort();
  },[path,reload]);

  async function run(fn:()=>Promise<void>) {
    if(lock.current)return;
    lock.current=true;setBusy(true);setError("");
    try{await fn();}catch(cause){setError(cause instanceof Error?cause.message:"요청을 처리하지 못했습니다.");}
    finally{lock.current=false;setBusy(false);}
  }
  function move(next:1|2|3) {setStep(next);setError("");window.scrollTo({top:0,behavior:"instant"});}
  function checkAmount() {
    if(!selected.length)return;
    void run(async()=>{
      const result=await apiPost<Quote>(path+"/refund-quote",{orderItemIds:selected});
      setQuote(result);setAccountConfirmed(false);setConfirmed(false);setAttempted(false);requestKey.current=crypto.randomUUID();move(2);
    });
  }
  function accountNext(event:FormEvent) {
    event.preventDefault();
    if(!quote||busy)return;
    if(!account.bank.trim()||!account.accountHolder.trim()||!/^\d{6,20}$/.test(account.accountNumber.replace(/[ -]/g,""))){setError("은행, 계좌번호, 예금주를 확인해 주세요.");return;}
    if(Date.parse(quote.expiresAt)<=Date.now()){checkAmount();return;}
    setAccountConfirmed(false);setConfirmed(false);move(3);
  }
  function submit() {
    if(!quote||!confirmed||!accountConfirmed||!requestKey.current||lock.current)return;
    const key=requestKey.current;
    setAttempted(true);
    void run(async()=>{
      try {
        const result=await apiPost<Refund>(path+"/refund-request",{orderItemIds:selected,quoteToken:quote.quoteToken,...account},{"Idempotency-Key":key});
        if(!result?.id)throw new Error("접수 결과를 확인하지 못했습니다. 같은 요청을 다시 확인해 주세요.");
        setReceipt(result);setAccount(initialAccount);setBankChoice("");setQuote(null);setConfirmed(false);requestKey.current=null;window.scrollTo({top:0,behavior:"instant"});router.refresh();
      } catch(cause) {
        // An ambiguous response must be retried with the identical request/key.
        // A definitive validation/state rejection can be corrected or re-quoted.
        if(cause instanceof IdentityApiError && cause.code==="INVALID_STATE_TRANSITION" && cause.details.reason==="REFUND_QUOTE_EXPIRED_OR_CHANGED"){setAttempted(false);setConfirmed(false);}
        else if(cause instanceof IdentityApiError && cause.status>=400 && cause.status<500 && ![408,409,425,429].includes(cause.status))setAttempted(false);
        throw cause;
      }
    });
  }
  const chosen=overview?.seats.filter(s=>selected.includes(s.id))??[];
  const labels=chosen.map(s=>s.label).join(" · ");
  const all=Boolean(overview?.seats.length)&&selected.length===overview?.seats.length;
  const back=()=>{if(step===3&&!attempted)move(2);else if(step===2){setQuote(null);requestKey.current=null;move(1);}};

  return <>
    <header className="sticky top-0 z-20 border-b border-rule bg-paper">
      <div className="mx-auto grid h-14 w-full max-w-[45rem] grid-cols-[44px_minmax(0,1fr)_44px] items-center px-3 sm:px-5">
        {step===1||receipt?<Link href={detailHref} aria-label="뒤로 가기" className="grid size-11 place-items-center rounded-sm hover:bg-wash"><BackIcon/></Link>:<button type="button" aria-label="이전 단계" disabled={busy||attempted} onClick={back} className="grid size-11 place-items-center rounded-sm hover:bg-wash disabled:opacity-30"><BackIcon/></button>}
        <h1 className="text-center text-[1.0625rem] font-bold tracking-tight">{receipt?"환불 접수":title}</h1>
        {busy?<span/>:<Link href={detailHref} className="grid min-h-11 place-items-center text-sm font-semibold text-char-2">닫기</Link>}
      </div>
    </header>
    <main className="mx-auto flex w-full max-w-[35rem] flex-1 flex-col gap-6 px-5 py-6 pb-[calc(7rem+env(safe-area-inset-bottom,0px))] sm:px-8 md:py-9">
      {receipt?<section className="grid gap-5">
        <div className="grid gap-2"><span className="grid size-11 place-items-center rounded-full bg-wash text-xl" aria-hidden>✓</span><h2 className="text-2xl font-bold tracking-tight">환불 신청이 접수되었습니다.</h2><p className="font-semibold">{statuses[receipt.status] ?? "환불 대기 중"}</p><p className="text-sm leading-relaxed text-char-2">선택한 티켓은 취소되었습니다. 제작진이 신청 접수일로부터 3영업일 이내 환불 계좌로 송금합니다.</p></div>
        <dl className="rounded-sm border border-rule px-4"><Row label="취소 좌석">{receipt.seatLabels.join(" · ")} · {receipt.seatLabels.length}매</Row>{receipt.original!==undefined&&receipt.fee!==undefined&&<><Row label="기존 결제 금액">{formatWon(receipt.original)}</Row><Row label="취소 수수료">{formatWon(receipt.fee)}</Row></>}<Row label="환불 예정 금액">{formatWon(receipt.amount)}</Row><Row label="진행 상태">{statuses[receipt.status]??"환불 접수"}</Row></dl>
        <p className="text-sm text-char-3">내 예매에서 환불 진행 상태를 확인할 수 있습니다.</p>
        <Link href={detailHref} prefetch={false} className={primary} onClick={()=>{setReceipt(null);setOverview(null);setSelected([]);setAttempted(false);setStep(1);setReload(v=>v+1);}}>예매 상세로 돌아가기</Link>
      </section>:!overview?<>{error?<div role="alert" className="grid gap-3"><p className="text-sm text-char-2">{error}</p><button type="button" className={primary} onClick={()=>{setError("");setReload(v=>v+1);}}>다시 불러오기</button></div>:<CustomerLoading label="환불 정보를 불러오는 중"/>}</>:<>
        {overview.seats.length>0&&<div aria-label={`환불 신청 ${step}/3 단계`} className="grid gap-2"><p className="text-xs font-semibold tabular-nums text-char-3">0{step} / 03</p><div className="grid grid-cols-3 gap-1.5" aria-hidden>{[1,2,3].map(n=><span key={n} className={"h-0.5 "+(n<=step?"bg-char":"bg-rule")}/>)}</div></div>}
        {error&&<p role="alert" className="border-l-2 border-char bg-wash p-3 text-sm text-char">{error}</p>}
        {step===1&&<>
          {overview.seats.length>0?<><div className="grid gap-2"><h2 className="text-2xl font-bold leading-tight tracking-tight">취소할 티켓을<br/>선택해 주세요.</h2><p className="text-sm text-char-3">전체 또는 일부 좌석을 취소할 수 있습니다.</p></div>
          <section className="rounded-sm border border-rule px-4 py-4"><h3 className="font-bold">뮤지컬 〈{showTitle}〉</h3><p className="mt-1 text-sm text-char-3">{fullFmt.format(new Date(startsAt))}</p>
            <fieldset disabled={busy} className="mt-3 divide-y divide-rule"><legend className="sr-only">취소할 좌석</legend>
              <label className="flex min-h-12 cursor-pointer items-center gap-3"><input type="checkbox" className="size-5 accent-char" checked={all} onChange={()=>setSelected(all?[]:overview.seats.map(s=>s.id))}/><span className="flex-1 text-sm font-medium">전체 선택</span><span className="text-sm text-char-3">{overview.seats.length}매</span></label>
              {overview.seats.map(seat=><label key={seat.id} className="flex min-h-12 cursor-pointer items-center gap-3"><input type="checkbox" className="size-5 accent-char" checked={selected.includes(seat.id)} onChange={e=>setSelected(old=>e.target.checked?[...old,seat.id]:old.filter(id=>id!==seat.id))}/><span className="flex-1 text-sm font-medium">{seat.label}</span><strong className="text-sm tabular-nums">{formatWon(seat.price)}</strong></label>)}
            </fieldset>
          </section><div className="flex justify-between text-sm"><span>선택한 티켓</span><strong>{selected.length}매</strong></div><p className="text-sm text-char-3">다음 단계에서 정확한 환불 금액을 확인합니다.</p>
          </>:<div className="grid gap-2"><h2 className="text-xl font-bold">취소할 수 있는 티켓이 없습니다.</h2><p className="text-sm text-char-2">이미 취소된 티켓 또는 취소 가능 기한이 지난 티켓은 다시 취소할 수 없습니다.</p></div>}
          {overview.refunds.length>0&&<section className="grid gap-2 border-t border-rule pt-5"><h3 className="font-bold">환불 내역</h3>{overview.refunds.map(refund=><div key={refund.id} className="grid gap-1 border-b border-rule py-3 text-sm"><div className="flex justify-between gap-2"><span className="font-semibold">{statuses[refund.status]??"환불 상태 확인 필요"}</span><strong className="tabular-nums">{formatWon(refund.amount)}</strong></div><p className="text-char-3">{refund.seatLabels.join(" · ")}</p></div>)}<button type="button" className="justify-self-start py-2 text-xs text-char-2 underline underline-offset-4" onClick={()=>{setOverview(null);setSelected([]);setError("");setReload(v=>v+1);}}>환불 상태 새로고침</button></section>}
        </>}
        {step===2&&quote&&<><section className="grid gap-1"><p className="text-sm text-char-3">환불 예정 금액</p><h2 className="text-3xl font-bold tracking-tight tabular-nums">{formatWon(quote.total)}</h2><dl className="mt-2"><Row label={`취소 티켓 ${chosen.length}매`}>{formatWon(quote.total+quote.fee)}</Row><Row label={quote.feeRate===undefined?"취소 수수료":`취소 수수료 (${quote.feeRate}%)`}>{formatWon(quote.fee)}</Row></dl><Link href="/refund-policy" className="text-xs text-char-3 underline underline-offset-4">취소·환불 규정</Link></section>
          <form id="refund-account-form" onSubmit={accountNext} autoComplete="off" className="grid gap-4"><h3 className="text-base font-bold">환불받을 계좌</h3>
            <div className="grid gap-1 rounded-sm border border-red-200 bg-red-50 px-3 py-3 text-sm leading-relaxed text-red-900">
              <strong>환불 계좌 정보를 정확하게 입력해 주세요.</strong>
              <p>은행, 계좌번호, 예금주의 일치 여부를 자동으로 확인할 수 없습니다. 잘못 입력하면 환불이 지연되거나 잘못된 계좌로 송금될 수 있습니다.</p>
            </div>
            <label className="text-sm font-semibold">은행<select className={input} required value={bankChoice} onChange={e=>{setBankChoice(e.target.value);setAccount(a=>({...a,bank:e.target.value==="기타"?"":e.target.value}));}}><option value="">은행을 선택하세요</option>{banks.map(b=><option key={b}>{b}</option>)}</select></label>
            {bankChoice==="기타"&&<label className="text-sm font-semibold">은행명<input className={input} required maxLength={40} value={account.bank} onChange={e=>setAccount(a=>({...a,bank:e.target.value}))}/></label>}
            <label className="text-sm font-semibold">계좌번호<input className={input} required inputMode="numeric" maxLength={30} placeholder="계좌번호 입력" value={account.accountNumber} onChange={e=>setAccount(a=>({...a,accountNumber:e.target.value}))}/></label>
            <label className="text-sm font-semibold">예금주<input className={input} required maxLength={60} placeholder="예금주 이름" value={account.accountHolder} onChange={e=>setAccount(a=>({...a,accountHolder:e.target.value}))}/></label>
          </form>
        </>}
        {step===3&&quote&&<><div className="grid gap-2"><h2 className="text-2xl font-bold tracking-tight">예매를 취소할까요?</h2><p className="text-sm text-char-3">신청하면 선택한 티켓은 즉시 취소됩니다.</p></div>
          <dl className="rounded-sm border border-rule px-4"><Row label="취소 좌석">{labels} · {chosen.length}매</Row><Row label="기존 결제 금액">{formatWon(quote.total+quote.fee)}</Row><Row label={quote.feeRate===undefined?"취소 수수료":`취소 수수료 (${quote.feeRate}%)`}>{formatWon(quote.fee)}</Row><Row label="환불 예정 금액">{formatWon(quote.total)}</Row><Row label="환불 계좌">{account.bank}<br/>{account.accountNumber.replace(/[^0-9]/g,"")}<br/>{account.accountHolder}</Row></dl>
          <div className="grid gap-1 rounded-sm bg-wash p-4 text-sm"><strong className="text-red-800">취소한 티켓은 복구할 수 없습니다.</strong><p className="text-char-2">환불 접수일로부터 3영업일 이내 제작진이 직접 송금합니다.</p></div>
          <label className="flex items-start gap-3 rounded-sm border border-red-200 bg-red-50 px-3 py-3 text-sm font-medium leading-relaxed text-red-900"><input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-red-800" checked={accountConfirmed} disabled={busy||attempted} onChange={e=>setAccountConfirmed(e.target.checked)}/>은행, 계좌번호 전체와 예금주를 다시 확인했습니다.</label>
          <label className="flex items-start gap-3 text-sm leading-relaxed"><input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-char" checked={confirmed} disabled={busy||attempted} onChange={e=>setConfirmed(e.target.checked)}/>취소 내용과 환불 금액을 확인했습니다.</label>
          {!attempted&&<button type="button" onClick={checkAmount} disabled={busy} className="justify-self-start text-xs text-char-3 underline underline-offset-4">환불 금액 다시 확인</button>}
          {attempted&&error&&<p className="text-xs text-char-3">응답이 확인되지 않았습니다. 같은 요청으로 다시 시도하거나 예매 상세에서 최신 환불 내역을 확인해 주세요.</p>}
        </>}
      </>}
    </main>
    {!receipt&&overview&&overview.seats.length>0&&<div className="fixed inset-x-0 bottom-0 z-20 border-t border-rule bg-paper pb-[env(safe-area-inset-bottom,0px)]"><div className="mx-auto max-w-[35rem] px-5 py-3 sm:px-8">
      {step===1?<button type="button" disabled={!selected.length||busy} onClick={checkAmount} className={primary}>{busy?"확인 중…":"환불 금액 확인"}</button>:step===2?<button type="submit" form="refund-account-form" disabled={busy} className={primary}>{busy?"확인 중…":"다음"}</button>:<button type="button" disabled={!confirmed||!accountConfirmed||busy} onClick={submit} className="min-h-12 w-full rounded-[0.25rem] bg-red-800 px-4 text-sm font-semibold text-white hover:bg-red-900 disabled:bg-wash disabled:text-char-3">{busy?"접수 중…":attempted?"같은 요청 다시 확인":"취소 확정 및 환불 신청"}</button>}
    </div></div>}
  </>;
}

function BackIcon(){return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="size-6"><path d="m15 5-7 7 7 7" strokeLinecap="round" strokeLinejoin="round"/></svg>;}
