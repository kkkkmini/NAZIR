"use client";

import { useEffect, useRef, useState } from "react";
import { SURVEY_NOTICE, SURVEY_TRANSFER_NOTICE } from "@/shared/order-source-survey";

export const SURVEY_CHOICES = [
  { code: "REFERRAL", label: "지인 추천", detail: "친구, 가족, 배우·제작진" },
  { code: "ORGANIZATION", label: "교회·단체 홍보", detail: "교회, 학교, 모임 등의 공지" },
  { code: "SOCIAL", label: "SNS", detail: "인스타그램, 유튜브 등" },
  { code: "SEARCH", label: "인터넷 검색", detail: "네이버, 구글 등" },
  { code: "OTHER", label: "기타", detail: "직접 입력" },
] as const;
type SurveyCode = typeof SURVEY_CHOICES[number]["code"] | "UNKNOWN";
export type SurveyAnswer = { code: SurveyCode; detail?: string };
const choiceClass = "group flex min-h-12 w-full items-center gap-3 rounded-lg border border-rule px-3 py-2.5 text-left transition-colors hover:border-char-3 hover:bg-wash active:bg-wash focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-char disabled:opacity-50";
const linkClass = "min-h-10 px-2 text-sm text-char-3 underline underline-offset-4 disabled:opacity-50";

function SourceIcon({code}: {code: Exclude<SurveyCode, "UNKNOWN">}) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" className="size-[19px] shrink-0 text-char-2">
    {code==="REFERRAL" && <><circle cx="9" cy="7" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M16 4.5a3 3 0 0 1 0 5.8M18 14a5 5 0 0 1 3 4.5V20"/></>}
    {code==="ORGANIZATION" && <><path d="M4 10h4l11-5v14L8 14H4a2 2 0 0 1-2-2 2 2 0 0 1 2-2Z"/><path d="m6 14 2 6h3l-2-6M22 10v4"/></>}
    {code==="SOCIAL" && <><rect x="6" y="2.5" width="12" height="19" rx="2"/><path d="M10 5h4M11 18.5h2"/></>}
    {code==="SEARCH" && <><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 4.5 4.5"/></>}
    {code==="OTHER" && <><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></>}
  </svg>;
}

export function OrderSourceSurvey({ aggregate=false, onSave, onDismiss, onWithdraw, enabled = true, requireConsent = false }: { aggregate?:boolean; onSave: (answer: SurveyAnswer) => Promise<void>; onDismiss?: () => void; onWithdraw?: () => Promise<void>; enabled?: boolean; requireConsent?: boolean }) {
  const [saved, setSaved] = useState<SurveyAnswer | null>(null);
  const [view, setView] = useState<"question" | "other" | "done" | "skipped">("question");
  const [detail, setDetail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [analytics, setAnalytics] = useState(false);
  const [overseas, setOverseas] = useState(false);
  const consented = !requireConsent || (analytics && overseas);
  const saving = useRef(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const isOpen = view === "question" || view === "other";

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (isOpen && !dialog.open) {
      dialog.showModal();
      titleRef.current?.focus({preventScroll:true});
    } else if (!isOpen && dialog.open) {
      dialog.close();
    }
  }, [isOpen]);

  function dismiss() {
    if (saving.current) return;
    setError("");
    setView(saved ? "done" : "skipped");
    onDismiss?.();
  }

  async function save(answer: SurveyAnswer) {
    if (saving.current || !consented || !enabled) return;
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      await onSave(answer);
      setSaved(answer);
      setView("done");
      onDismiss?.();
    } catch {
      setError("답변을 저장하지 못했습니다. 다시 시도해 주세요.");
    } finally {
      setBusy(false);
      saving.current = false;
    }
  }
  async function withdraw() {
    if (saving.current || !onWithdraw) return;
    saving.current = true;
    setBusy(true);
    try { await onWithdraw(); setSaved(null); setView("skipped"); setAnalytics(false); setOverseas(false); }
    catch { setError("삭제하지 못했습니다. 다시 시도해 주세요."); setView("question"); }
    finally { setBusy(false); saving.current = false; }
  }
  const label = saved?.code === "UNKNOWN" ? "잘 기억나지 않아요" : SURVEY_CHOICES.find(c => c.code === saved?.code)?.label;
  return <>
    {view==="done" && saved && <section aria-label="공연 소식 설문 응답 완료" className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded border border-rule bg-wash px-4 py-2 text-sm">
      <span aria-hidden className="grid size-5 shrink-0 place-items-center rounded-full bg-char text-xs font-bold text-white">✓</span>
      <span role="status" className="font-semibold text-char">응답 완료</span>
      <span className="min-w-0 flex-1 break-words text-char-2">{label}{saved.detail ? " · "+saved.detail : ""}</span>
      {!aggregate && <button type="button" className={linkClass+" ml-auto"} onClick={() => {setError("");setView("question");}}>수정</button>}
      {onWithdraw && <button type="button" disabled={busy} className={linkClass} onClick={()=>void withdraw()}>응답 삭제</button>}
    </section>}
    <dialog ref={dialogRef} aria-labelledby="order-source-heading" onCancel={event=>{event.preventDefault();dismiss();}} className="theme-a fixed inset-x-0 bottom-0 top-auto m-0 max-h-[92dvh] w-full max-w-none overflow-y-auto overscroll-contain rounded-t-2xl border-0 bg-paper px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-char shadow-xl backdrop:bg-black/45 md:inset-0 md:m-auto md:max-h-[92dvh] md:w-[460px] md:max-w-[calc(100%_-_2rem)] md:rounded-2xl md:p-6">
      <div aria-hidden="true" className="mx-auto mb-3 h-1 w-9 rounded-full bg-rule md:hidden"/>
      {!saved ? <>
        <header className="flex flex-col items-center gap-2 pb-5 pt-1 text-center">
          <span aria-hidden="true" className="grid size-12 place-items-center rounded-full bg-[#edf3ee] text-[#35614a]">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-6"><path d="m5 12 4.5 4.5L19 7"/></svg>
          </span>
          <h3 ref={titleRef} tabIndex={-1} id="order-source-heading" className="mt-1 break-keep text-xl font-bold tracking-[-0.03em] text-char focus:outline-none">입금 신고가 접수되었습니다</h3>
          <p className="break-keep text-sm leading-relaxed text-char-2">입금 확인 후 예매가 확정됩니다.</p>
        </header>
        {enabled && <div className="mb-3 grid gap-1 border-t border-rule pt-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h4 className="text-base font-semibold tracking-tight text-char">공연 소식을 어디서 접하셨나요?</h4>
            <span className="text-xs text-char-3">선택</span>
          </div>
          <p className="text-xs leading-relaxed text-char-2">{aggregate?"선택한 항목만 일별로 집계하며 예매와 연결하지 않습니다.":"답변은 향후 공연 홍보에 활용됩니다."}</p>
        </div>}
      </> : <header className="mb-4 grid gap-1">
        <h3 ref={titleRef} tabIndex={-1} id="order-source-heading" className="text-base font-bold tracking-tight text-char focus:outline-none">공연 소식을 어디서 접하셨나요?</h3>
        <p className="text-xs text-char-2">답변을 수정할 수 있습니다.</p>
      </header>}
      {enabled && <>
      {requireConsent && !saved && <div className="mb-3 grid gap-2 text-xs text-char-2">
        <details><summary className="cursor-pointer underline underline-offset-2">설문 개인정보 안내</summary><p className="mt-2 leading-relaxed">{SURVEY_NOTICE}</p><p className="mt-2 leading-relaxed">{SURVEY_TRANSFER_NOTICE}</p></details>
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-char" checked={analytics} onChange={e=>setAnalytics(e.target.checked)}/> 만 14세 이상이며 설문 정보 수집·이용에 동의합니다 (선택)</label>
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-char" checked={overseas} onChange={e=>setOverseas(e.target.checked)}/> 설문 정보 국외 처리에 동의합니다 (선택)</label>
      </div>}
      <div className="grid gap-2">
        {SURVEY_CHOICES.map(choice => (
          <div key={choice.code} className="grid gap-2">
            <button type="button" disabled={busy||!consented} className={choiceClass+(view==="other"&&choice.code==="OTHER"?" border-char":"")} aria-expanded={choice.code==="OTHER"?view==="other":undefined} onClick={() => {
              setError("");
              if (!aggregate && choice.code === "OTHER") { setView("other"); return; }
              void save({code:choice.code});
            }}>
              <span className="grid size-8 shrink-0 place-items-center rounded-md bg-wash transition-colors group-hover:bg-paper"><SourceIcon code={choice.code}/></span>
              <span className="grid min-w-0 gap-0.5"><span className="text-sm font-semibold text-char">{choice.label}</span>{choice.detail && !(aggregate && choice.code==="OTHER") && <span className="text-xs text-char-3">{choice.detail}</span>}</span>
            </button>
            {choice.code==="OTHER" && view==="other" && <form className="grid gap-2 rounded bg-wash p-3" onSubmit={event=>{event.preventDefault();if(detail.trim())void save({code:"OTHER",detail:detail.trim()});}}>
              <label htmlFor="survey-other" className="text-xs font-medium text-char-2">어디서 접하셨나요?</label>
              <input id="survey-other" type="text" className="min-h-11 w-full rounded border border-rule bg-paper px-3 text-base text-char" placeholder="예: 공연 포스터" maxLength={60} value={detail} disabled={busy} onChange={e=>setDetail(e.target.value)} />
              <div className="flex items-start justify-between gap-2 text-xs text-char-3"><span>이름, 연락처 등 개인정보는 제외해 주세요.</span><span className="shrink-0 tabular-nums">{detail.length}/60</span></div>
              <button disabled={busy||!detail.trim()} className="min-h-11 rounded bg-btn px-4 text-sm font-semibold text-white disabled:bg-rule disabled:text-char-3" type="submit">{busy?"저장 중…":"답변 제출"}</button>
            </form>}
          </div>
        ))}
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {busy && <p role="status" className="text-xs text-char-3">답변 저장 중…</p>}
      <div className="mt-2 flex justify-center">
        <button type="button" className={linkClass} disabled={busy||!consented} onClick={()=>void save({code:"UNKNOWN"})}>잘 기억나지 않아요</button>
      </div>
      </>}
      <footer className="mt-2 border-t border-rule pt-4">
        <button type="button" disabled={busy} onClick={dismiss} className="flex min-h-12 w-full items-center justify-center rounded-md bg-btn px-4 text-sm font-semibold text-white transition-colors hover:bg-btn-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50">{saved?"수정 취소":"확인"}</button>
      </footer>
    </dialog>
  </>;
}
