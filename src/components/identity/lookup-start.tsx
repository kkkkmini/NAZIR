"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { IdentityStartMode } from "@/server/identity/identity-start-mode";
import { timeFmt } from "@/components/booking/format";
import type { ApiIdentitySession } from "@/server/api-contract/identity";
import { asLookupSession, getIdentitySession, IdentityApiError, startVerification } from "./identity-api";
import { saveStartedPurpose } from "./identity-purpose";
import {
  CALLBACK_LABEL,
  PREVIEW_CALLBACK_RESULTS,
  PREVIEW_START_RESULTS,
  PREVIEW_VID,
  type PreviewCallbackResult,
  type PreviewStartResult,
} from "./preview-results";

/**
 * A4-1 조회용 본인인증 시작 — A안(화이트 미니멀). A3-2(verify-start)와 같은 틀, 회차 선택 없음.
 * - not-ready: 인증 API·본인확인 서비스 연동 전 → 버튼 비활성 "본인인증 준비 중".
 * - dev-preview: 화면 상태 미리보기. 인증을 시작하지 않고 A7 미리보기로 이동한다.
 *   실제 연동 시 POST /identity-verifications {purpose:"LOOKUP"} 응답의 launch(인증 URL)로 같은 창에서 이동한다.
 * 이 화면은 인증 결과나 조회 권한을 판단하지 않는다.
 */
type ViewState = "idle" | "starting" | "error-provider" | "error-rate" | "error-other";

const STEPS = ["휴대전화 본인확인 서비스 화면으로 이동", "본인 명의 휴대전화로 인증", "이 사이트로 돌아와 인증 결과 확인", "내 예매 목록 확인"];

const NOTES = [
  "본인 명의 휴대전화로 인증해 주세요.",
  "인증을 시작한 브라우저를 닫지 말고 진행해 주세요.",
  "인증 후 10분 동안 예매 내역을 확인할 수 있으며, 이 시간은 연장되지 않습니다.",
  "예매할 때 인증한 본인 명의 휴대전화로 인증해야 내 예매가 조회됩니다.",
  "인증을 취소하거나 인증에 실패하면 이 화면으로 돌아와 다시 인증할 수 있습니다.",
];

export function LookupStart({ mode,manualTransfer=false }: { mode: IdentityStartMode;manualTransfer?:boolean }) {
  const router = useRouter();
  const dev = mode === "dev-preview";
  const live = mode === "live";
  const active = dev || live;
  const [view, setView] = useState<ViewState>("idle");
  const [startResult, setStartResult] = useState<PreviewStartResult>("ok");
  const [callbackResult, setCallbackResult] = useState<PreviewCallbackResult>("success");
  const timer = useRef<number | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const inFlight = useRef(false);
  // [임시] A4-2(내 예매 목록) 연결 전: 이미 유효한 LOOKUP 인증 세션이 있으면 다시 인증을 요구하지 않는다(서버 세션으로만 판단).
  const [session, setSession] = useState<ApiIdentitySession | null>(null);
  useEffect(() => {
    if (!live) return;
    let alive = true;
    getIdentitySession()
      .then((s) => alive && setSession(asLookupSession(s, Date.now())))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [live]);
  const verified = live && session !== null; // 만료·없음은 서버가 401로 답한다(null)

  // 다른 화면에 다녀오면(Activity 상태 보존) 진행 중 상태를 푼다.
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
      inFlight.current = false;
      setView("idle");
    },
    [],
  );

  // 실제 흐름: bootstrap → POST /identity-verifications → 서버가 준 launch.url로 같은 창에서 이동.
  // 성공 여부는 여기서 판단하지 않는다(A7의 claim 응답으로만 정한다). 중복 클릭은 inFlight로 막는다.
  async function startLive() {
    inFlight.current = true;
    try {
      const r = await startVerification("LOOKUP",manualTransfer);
      saveStartedPurpose("LOOKUP");
      window.location.assign(r.launch.url);
    } catch (e) {
      inFlight.current = false;
      const code = e instanceof IdentityApiError ? e.code : "";
      if (code === "PROVIDER_UNAVAILABLE" || code === "IDENTITY_START_FAILED") return setView("error-provider");
      if (code === "RATE_LIMITED" || code === "RATE_LIMIT_UNAVAILABLE" || code === "REQUEST_IN_PROGRESS") return setView("error-rate");
      setErrorMessage(e instanceof IdentityApiError ? e.message : "일시적인 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.");
      setView("error-other");
    }
  }

  function start() {
    if (!active || inFlight.current) return;
    setView("starting");
    if (live) return void startLive();
    saveStartedPurpose("LOOKUP");
    // [DEV] 서버 응답 대신 미리보기 선택값으로 상태를 보여준다.
    timer.current = window.setTimeout(() => {
      timer.current = null;
      if (startResult === "provider-unavailable") return setView("error-provider");
      if (startResult === "rate-limited") return setView("error-rate");
      router.push(`/identity/complete?vid=${PREVIEW_VID}&result=${callbackResult}&purpose=LOOKUP`);
    }, 700);
  }

  const canStart = !verified && active && view !== "starting";
  const label = verified ? "본인인증 완료" : mode === "not-ready" ? "본인인증 준비 중" : view === "starting" ? "인증 화면으로 이동 중…" : manualTransfer?"카카오 로그인":"휴대전화 본인인증";
  const error =
    view === "error-provider"
      ? manualTransfer ? "카카오에 연결하지 못했어요. 다시 시도해 주세요." : "휴대전화 본인확인 서비스에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요."
      : view === "error-rate"
        ? "요청이 많습니다. 잠시 후 다시 시도해 주세요."
        : view === "error-other"
          ? errorMessage
          : null;
  const helper = verified
    ? `${(session!.fullName ?? session!.displayName) ? (session!.fullName ?? session!.displayName) + " 님, " : ""}본인인증이 완료되었습니다(${timeFmt.format(new Date(session!.expiresAt))}까지 유효). 내 예매 목록 화면은 준비 중입니다.`
    : mode === "not-ready"
      ? "예매 확인 기능을 준비하고 있습니다. 준비가 끝나면 이곳에서 인증 후 내 예매를 조회할 수 있습니다."
      : "인증이 끝나면 내 예매 목록으로 이어집니다.";

  const button = (
    <button
      type="button"
      onClick={start}
      disabled={!canStart}
      aria-busy={view === "starting"}
      data-action="start-lookup"
      className="min-h-12 w-full rounded-[0.25rem] bg-btn px-6 text-[0.9375rem] font-semibold text-white transition-colors hover:bg-btn-hover disabled:cursor-not-allowed disabled:bg-wash disabled:text-char-3 lg:min-h-[3.25rem] lg:text-base"
    >
      {label}
      {dev && view !== "starting" && <span className="ml-2 rounded-sm bg-white/15 px-1.5 py-0.5 text-[0.6rem] font-semibold tracking-wider">DEV</span>}
    </button>
  );

  if (manualTransfer) return (
    <section aria-labelledby="lookup-heading" className="mx-auto flex min-h-[min(55vh,28rem)] w-full max-w-[23rem] flex-col justify-center gap-6 py-10 sm:py-14">
      <div className="grid gap-2 text-center">
        <h1 id="lookup-heading" className="text-2xl font-bold tracking-tight md:text-[1.75rem]">내 예매</h1>
        <p className="text-sm leading-relaxed text-char-2">예매할 때 사용한 카카오 계정으로<br className="hidden sm:block"/> 로그인해 주세요.</p>
      </div>
      <div className="grid gap-3">
        {error && <p role="alert" className="text-center text-sm leading-relaxed text-char-2">{error}</p>}
        {verified ? <button type="button" onClick={()=>window.location.reload()} className="min-h-12 rounded-md bg-btn px-4 text-sm font-semibold text-white">내 예매 다시 조회</button> :
          <button type="button" onClick={start} disabled={!canStart} aria-busy={view==="starting"} data-action="start-lookup" className="relative flex min-h-12 w-full items-center justify-center rounded-[6px] bg-[#FEE500] px-12 text-[0.9375rem] font-semibold text-[#191919] transition-colors hover:bg-[#F4DA00] disabled:cursor-not-allowed disabled:opacity-60">
            <svg aria-hidden="true" viewBox="0 0 24 24" className="absolute left-4 size-5 fill-current"><path d="M12 4C6.48 4 2 7.45 2 11.7c0 2.77 1.87 5.2 4.68 6.56l-.94 3.44a.35.35 0 0 0 .52.4l4.01-2.66c.57.07 1.15.11 1.73.11 5.52 0 10-3.45 10-7.7S17.52 4 12 4Z"/></svg>
            {view==="starting"?"로그인하는 중…":mode==="not-ready"?"카카오 로그인 준비 중":"카카오 로그인"}{dev&&view!=="starting"?" (DEV)":""}
          </button>}
        {mode==="not-ready"&&<p className="text-center text-xs text-char-3">현재 예매 확인을 이용할 수 없습니다.</p>}
      </div>
      <Link href="/policies/support" className="self-center text-xs text-char-3 underline underline-offset-4 hover:text-char">예매 관련 문의</Link>
      {dev&&<details className="text-xs text-char-3"><summary className="cursor-pointer">[DEV] 상태 미리보기</summary><div className="mt-2 grid gap-2">
        <label>시작 결과 <select value={startResult} onChange={e=>{setStartResult(e.target.value as PreviewStartResult);setView("idle");}} data-dev-start-sim>{PREVIEW_START_RESULTS.map(r=><option key={r} value={r}>{r}</option>)}</select></label>
        <label>복귀 결과 <select value={callbackResult} onChange={e=>setCallbackResult(e.target.value as PreviewCallbackResult)} data-dev-callback-sim>{PREVIEW_CALLBACK_RESULTS.map(r=><option key={r} value={r}>{CALLBACK_LABEL[r]}</option>)}</select></label>
      </div></details>}
    </section>
  );

  return (
    <div className="pb-[calc(7rem+env(safe-area-inset-bottom,0px))] lg:pb-0">
      <div className="grid grid-cols-1 gap-9 lg:grid-cols-[minmax(0,1fr)_21rem] lg:gap-0 lg:border-t-2 lg:border-char">
        <div className="flex min-w-0 flex-col gap-9 lg:border-r lg:border-rule lg:py-8 lg:pr-12">
          <section aria-labelledby="how-title" className="flex flex-col gap-3">
            <h2 id="how-title" className="text-[0.9375rem] font-bold text-char md:text-base">
              조회 방법
            </h2>
            <ul className="flex flex-col gap-1.5 text-sm leading-relaxed text-char-2 md:text-[0.9375rem]">
              <li>{manualTransfer?"· 예매할 때 사용한 카카오 계정으로 로그인하면 내 예매를 조회할 수 있습니다.":"· 회원가입 없이, 예매할 때 인증한 본인 명의 휴대전화로 본인인증하면 내 예매를 조회할 수 있습니다."}</li>
              <li>· 전화번호 입력이나 주문 번호만으로는 조회할 수 없습니다.</li>
              <li>· 예매한 기기가 아니어도 이 화면에서 인증하면 조회할 수 있습니다.</li>
            </ul>
          </section>

          <section aria-labelledby="steps-title" className="flex flex-col gap-3">
            <h2 id="steps-title" className="text-[0.9375rem] font-bold text-char md:text-base">
              진행 순서
            </h2>
            <ol className="grid border-t border-rule sm:grid-cols-4 sm:border-t-0">
              {(manualTransfer?["카카오 로그인","계정 확인","사이트 복귀","내 예매 확인"]:STEPS).map((s, i) => (
                <li
                  key={s}
                  className="flex items-baseline gap-3 border-b border-rule py-2.5 text-sm text-char-2 sm:flex-col sm:gap-1.5 sm:border-b-0 sm:border-t-2 sm:border-t-rule sm:py-0 sm:pr-4 sm:pt-3 first:sm:border-t-char"
                >
                  <span className="text-xs font-semibold tabular-nums text-char-3">{String(i + 1).padStart(2, "0")}</span>
                  <span className={i === 0 ? "font-semibold text-char" : ""}>{s}</span>
                </li>
              ))}
            </ol>
          </section>

          <section aria-labelledby="scope-title" className="flex flex-col gap-3" data-lookup-scope>
            <h2 id="scope-title" className="text-[0.9375rem] font-bold text-char md:text-base">
              조회 전용 인증입니다
            </h2>
            <div className="flex flex-col gap-1.5 border-l-2 border-char bg-wash px-4 py-3 text-sm leading-relaxed text-char-2 md:text-[0.9375rem]">
              <p className="font-medium text-char">이 인증으로는 예매 내역 확인만 할 수 있습니다.</p>
              <p>결제를 기다리는 예매를 결제하거나 취소하려면 예매용 본인인증을 다시 해야 합니다.</p>
              <p>결제가 끝난 예매의 취소·환불은 이 화면에서 할 수 없으며, 문의 안내를 따라 주세요.</p>
            </div>
          </section>

          <section aria-labelledby="notes-title" className="flex flex-col gap-3">
            <h2 id="notes-title" className="text-[0.9375rem] font-bold text-char md:text-base">
              유의사항
            </h2>
            <ul className="flex flex-col gap-1.5 text-sm leading-relaxed text-char-2 md:text-[0.9375rem]">
              {(manualTransfer?["예매할 때 사용한 동일한 카카오 계정으로 로그인해 주세요.","카카오 로그인은 실명·전화번호 인증이 아닙니다."]:NOTES).map((n, i) => (
                <li key={n} className={i < 2 ? "font-medium text-char" : ""}>
                  · {n}
                </li>
              ))}
            </ul>
          </section>

          {dev && (
            <details className="group border-y border-dashed border-char-3/40 py-3 text-sm" data-dev-panel>
              <summary className="cursor-pointer list-none text-[0.8125rem] font-semibold text-char-2">
                <span className="mr-1 inline-block transition-transform group-open:rotate-90">›</span> [DEV] 상태 미리보기 — 실제 인증이 아닙니다
              </summary>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs text-char-3">
                  인증 시작 응답
                  <select
                    value={startResult}
                    onChange={(e) => {
                      setStartResult(e.target.value as PreviewStartResult);
                      setView("idle");
                    }}
                    data-dev-start-sim
                    className="rounded-[0.25rem] border border-rule bg-paper px-2 py-2 text-sm text-char"
                  >
                    {PREVIEW_START_RESULTS.map((r) => (
                      <option key={r} value={r}>
                        {r === "ok" ? "정상" : r === "provider-unavailable" ? "인증사 장애" : "요청 과다"}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs text-char-3">
                  인증 결과(복귀 후)
                  <select
                    value={callbackResult}
                    onChange={(e) => setCallbackResult(e.target.value as PreviewCallbackResult)}
                    data-dev-callback-sim
                    className="rounded-[0.25rem] border border-rule bg-paper px-2 py-2 text-sm text-char"
                  >
                    {PREVIEW_CALLBACK_RESULTS.map((r) => (
                      <option key={r} value={r}>
                        {CALLBACK_LABEL[r]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </details>
          )}
        </div>

        <aside aria-label="조회 본인인증 시작" className="hidden lg:flex lg:flex-col lg:gap-5 lg:py-8 lg:pl-10">
          <h2 className="text-base font-bold text-char">조회 본인인증</h2>
          <p className="text-[0.9375rem] text-char-2">휴대전화 본인확인 서비스</p>
          {error && (
            <p role="alert" className="border-l-2 border-char pl-3 text-sm text-char">
              {error}
            </p>
          )}
          {button}
          <p className="text-[0.8125rem] leading-relaxed text-char-3">{helper}</p>
        </aside>
      </div>

      <aside
        aria-label="조회 본인인증 시작"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-rule bg-paper/95 pb-[env(safe-area-inset-bottom,0px)] backdrop-blur lg:hidden"
      >
        <div className="mx-auto flex max-w-[77.5rem] flex-col gap-2 px-5 py-3 sm:px-8">
          {error && (
            <p role="alert" className="text-[0.8125rem] text-char">
              {error}
            </p>
          )}
          {button}
          {(mode === "not-ready" || verified) && <p className="text-xs text-char-3" data-lookup-verified={verified || undefined}>{helper}</p>}
        </div>
      </aside>
    </div>
  );
}
