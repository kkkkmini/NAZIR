"use client";

import { useRef, useState } from "react";

export const SURVEY_CHOICES = [
  { code: "REFERRAL", label: "지인 추천", detail: "친구, 가족, 배우·제작진" },
  { code: "ORGANIZATION", label: "교회·단체 홍보", detail: "교회, 학교, 모임 등의 공지" },
  { code: "SOCIAL", label: "SNS", detail: "인스타그램, 유튜브 등" },
  { code: "SEARCH", label: "인터넷 검색", detail: "네이버, 구글 등" },
  { code: "OTHER", label: "기타", detail: "직접 입력" },
] as const;
type SurveyCode = typeof SURVEY_CHOICES[number]["code"] | "UNKNOWN";
export type SurveyAnswer = { code: SurveyCode; detail?: string };
const choiceClass = "flex min-h-14 w-full items-center gap-3 rounded border border-rule px-4 py-3 text-left transition-colors hover:border-char-3 hover:bg-wash active:bg-wash focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-char disabled:opacity-50";
const linkClass = "min-h-10 px-2 text-sm text-char-3 underline underline-offset-4 disabled:opacity-50";

function SourceIcon({code}: {code: Exclude<SurveyCode, "UNKNOWN">}) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" className="size-5 shrink-0 text-char-2">
    {code==="REFERRAL" && <><circle cx="9" cy="7" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M16 4.5a3 3 0 0 1 0 5.8M18 14a5 5 0 0 1 3 4.5V20"/></>}
    {code==="ORGANIZATION" && <><path d="M4 10h4l11-5v14L8 14H4a2 2 0 0 1-2-2 2 2 0 0 1 2-2Z"/><path d="m6 14 2 6h3l-2-6M22 10v4"/></>}
    {code==="SOCIAL" && <><rect x="6" y="2.5" width="12" height="19" rx="2"/><path d="M10 5h4M11 18.5h2"/></>}
    {code==="SEARCH" && <><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 4.5 4.5"/></>}
    {code==="OTHER" && <><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></>}
  </svg>;
}

export function OrderSourceSurvey({ onSave }: { onSave: (answer: SurveyAnswer) => Promise<void> }) {
  const [saved, setSaved] = useState<SurveyAnswer | null>(null);
  const [view, setView] = useState<"question" | "other" | "done" | "skipped">("question");
  const [detail, setDetail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const saving = useRef(false);

  async function save(answer: SurveyAnswer) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      await onSave(answer);
      setSaved(answer);
      setView("done");
    } catch {
      setError("답변을 저장하지 못했습니다. 다시 시도해 주세요.");
    } finally {
      setBusy(false);
      saving.current = false;
    }
  }
  if (view === "skipped") return null;
  const label = saved?.code === "UNKNOWN" ? "잘 기억나지 않아요" : SURVEY_CHOICES.find(c => c.code === saved?.code)?.label;
  if (view === "done" && saved) return (
    <section aria-label="공연 소식 설문 응답 완료" className="grid gap-3 rounded border border-rule bg-wash p-4 md:p-5">
      <div className="flex items-center gap-2">
        <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-char text-xs font-bold text-white">✓</span>
        <h3 role="status" className="text-sm font-bold text-char">응답 완료</h3>
        <button type="button" className={linkClass+" ml-auto"} onClick={() => {setError("");setView("question");}}>수정</button>
      </div>
      <p className="text-sm text-char-2">답변해 주셔서 감사합니다.</p>
      <p className="break-words border-t border-rule pt-3 text-sm font-medium text-char">{label}{saved.detail ? " · "+saved.detail : ""}</p>
    </section>
  );
  return (
    <section aria-labelledby="order-source-heading" className="grid gap-4 rounded border border-rule p-4 md:p-5">
      <div className="grid gap-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-2">
          <h3 id="order-source-heading" className="text-base font-bold tracking-tight text-char">공연 소식을 어디서 접하셨나요?</h3>
          <span className="text-xs text-char-3">선택</span>
        </div>
        <p className="text-sm text-char-2">답변은 향후 공연 홍보에 활용됩니다.</p>
      </div>
      <div className="grid gap-2">
        {SURVEY_CHOICES.map(choice => (
          <div key={choice.code} className="grid gap-2">
            <button type="button" disabled={busy} className={choiceClass+(view==="other"&&choice.code==="OTHER"?" border-char":"")} aria-expanded={choice.code==="OTHER"?view==="other":undefined} onClick={() => {
              setError("");
              if (choice.code === "OTHER") { setView("other"); return; }
              void save({code:choice.code});
            }}>
              <SourceIcon code={choice.code}/>
              <span className="grid min-w-0 gap-0.5"><span className="text-sm font-semibold text-char">{choice.label}</span>{choice.detail && <span className="text-xs text-char-3">{choice.detail}</span>}</span>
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
      <div className="flex flex-wrap justify-center gap-x-3">
        <button type="button" className={linkClass} disabled={busy} onClick={()=>void save({code:"UNKNOWN"})}>잘 기억나지 않아요</button>
        <button type="button" className={linkClass} disabled={busy} onClick={()=>setView(saved?"done":"skipped")}>{saved?"수정 취소":"건너뛰기"}</button>
      </div>
    </section>
  );
}
