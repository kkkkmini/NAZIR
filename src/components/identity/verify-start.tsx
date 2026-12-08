"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { SessionInfo, useSelectedSession } from "@/components/booking/session-info";
import { readWish } from "@/components/booking/wish-seats";
import { clearTransferRecovery } from "@/components/order/transfer-links";
import { formatWon, fullFmt } from "@/components/booking/format";
import type { BookingSessionView } from "@/server/booking/session-types";
import type { IdentityStartMode } from "@/server/identity/identity-start-mode";
import { IdentityApiError, startVerification } from "./identity-api";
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
 * A3-2 본인인증 시작 — A안(화이트 미니멀).
 * - not-ready: 인증 API·휴대전화 본인확인 서비스 연동 전이므로 버튼 비활성 "본인인증 준비 중".
 * - dev-preview: 화면 상태 미리보기. 인증을 시작하지 않고, A7 미리보기로 이동한다.
 *   실제 연동 시에는 POST /identity-verifications 응답의 launch(인증 URL)로 같은 창에서 이동한다.
 * 인증 성공 여부는 이 화면이 판단하지 않는다(A7에서 서버 응답으로만 정한다).
 */
type ViewState = "idle" | "starting" | "error-provider" | "error-rate" | "error-other";

const STEPS = ["휴대전화 본인확인 서비스 화면으로 이동", "본인 명의 휴대전화로 인증", "이 사이트로 돌아와 인증 결과 확인", "좌석 선택"];

const NOTES = [
  "본인 명의 휴대전화로 인증해 주세요.",
  "인증을 시작한 브라우저를 닫지 말고 진행해 주세요.",
  "인증 후 30분 동안 예매를 진행할 수 있으며, 이 시간은 연장되지 않습니다.",
  "인증을 취소하거나 인증에 실패하면 이 화면으로 돌아와 다시 인증할 수 있습니다.",
];

export function VerifyStart({
  mode,
  showTitle,
  sessions,
  manualTransfer=false,
}: {
  manualTransfer?:boolean;
  mode: IdentityStartMode;
  showTitle: string;
  sessions: BookingSessionView[] | null;
}) {
  const router = useRouter();
  const dev = mode === "dev-preview";
  const live = mode === "live";
  const active = dev || live;
  const session = useSelectedSession(sessions);
  const hasSession = Boolean(session);
  const sessionId = session?.id;
  const [selection, setSelection] = useState<ReturnType<typeof readWish>>(null);
  useEffect(() => {
    if (!manualTransfer || !sessionId) return;
    const timer = window.setTimeout(() => setSelection(readWish(sessionId)), 0);
    return () => window.clearTimeout(timer);
  }, [manualTransfer, sessionId]);
  const [view, setView] = useState<ViewState>("idle");
  const [startResult, setStartResult] = useState<PreviewStartResult>("ok");
  const [callbackResult, setCallbackResult] = useState<PreviewCallbackResult>("success");

  const timer = useRef<number | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const inFlight = useRef(false);

  // cacheComponents 환경에서는 이 화면으로 돌아올 때(A7 → "다시 인증하기", 뒤로 가기) 이전 상태가 보존된다.
  // 화면이 가려질 때 진행 중 상태를 풀어, 돌아왔을 때 버튼이 "이동 중"에 멈춰 있지 않게 한다.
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
      if (manualTransfer) clearTransferRecovery();
      const r = await startVerification("BOOKING",manualTransfer);
      saveStartedPurpose("BOOKING");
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
    if (!active || !hasSession || inFlight.current) return;
    setView("starting");
    if (live) return void startLive();
    // 실패 시 A7이 이 화면으로 되돌려 보내기 위한 표시용 값(권한 판단에 쓰지 않음).
    saveStartedPurpose("BOOKING");
    // [DEV] 서버 응답 대신 미리보기 선택값으로 상태를 보여준다.
    timer.current = window.setTimeout(() => {
      timer.current = null;
      if (startResult === "provider-unavailable") return setView("error-provider");
      if (startResult === "rate-limited") return setView("error-rate");
      router.push(`/identity/complete?vid=${PREVIEW_VID}&result=${callbackResult}&purpose=BOOKING`);
    }, 700);
  }

  const canStart = active && hasSession && view !== "starting";
  const label = mode === "not-ready" ? "본인인증 준비 중" : view === "starting" ? "인증 화면으로 이동 중…" : manualTransfer?"카카오 로그인":"휴대전화 본인인증";
  const error =
    view === "error-provider"
      ? (manualTransfer?"카카오 로그인에 연결하지 못했습니다. 다시 시도해 주세요.":"휴대전화 본인확인 서비스에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.")
      : view === "error-rate"
        ? "요청이 많습니다. 잠시 후 다시 시도해 주세요."
        : view === "error-other"
          ? errorMessage
          : null;
  const helper =
    mode === "not-ready"
      ? "본인인증 기능을 준비하고 있습니다. 준비가 끝나면 이곳에서 인증을 시작할 수 있습니다."
      : hasSession
        ? "로그인 후 선택한 좌석을 확인하고 예매자 정보를 입력합니다."
        : "회차를 먼저 선택해 주세요.";

  const button = (
    <button
      type="button"
      onClick={start}
      disabled={!canStart}
      aria-busy={view === "starting"}
      data-action="start-verify"
      className="min-h-12 w-full rounded-[0.25rem] bg-btn px-6 text-[0.9375rem] font-semibold text-white transition-colors hover:bg-btn-hover disabled:cursor-not-allowed disabled:bg-wash disabled:text-char-3 lg:min-h-[3.25rem] lg:text-base"
    >
      {label}
      {dev && view !== "starting" && <span className="ml-2 rounded-sm bg-white/15 px-1.5 py-0.5 text-[0.6rem] font-semibold tracking-wider">DEV</span>}
    </button>
  );

  return (
    <div className="pb-[calc(7rem+env(safe-area-inset-bottom,0px))] lg:pb-0">
      <div className="grid grid-cols-1 gap-9 lg:grid-cols-[minmax(0,1fr)_21rem] lg:gap-0 lg:border-t-2 lg:border-char">
        {/* 본문 */}
        <div className="flex min-w-0 flex-col gap-9 lg:border-r lg:border-rule lg:py-8 lg:pr-12">
          <SessionInfo showTitle={showTitle} sessions={sessions} dev={dev} />
          {selection?.seats.length ? <p className="text-sm text-char-2">{selection.seats.map(seat => seat.label).join(", ")} · {formatWon(selection.seats.reduce((total, seat) => total + seat.price, 0))}</p> : null}

          <section aria-labelledby="why-title" className="flex flex-col gap-3">
            <h2 id="why-title" className="text-[0.9375rem] font-bold text-char md:text-base">
              {manualTransfer?"카카오 로그인이 필요한 이유":"본인인증이 필요한 이유"}
            </h2>
            <ul className="flex flex-col gap-1.5 text-sm leading-relaxed text-char-2 md:text-[0.9375rem]">
              <li>{manualTransfer?"· 카카오 계정으로 예매자를 식별합니다. 좌석은 입금 안내 요청 시 확보되며, 이름과 전화번호는 직접 입력합니다.":"· 고른 좌석을 확보하기 전에 휴대전화 본인인증이 필요합니다. 인증을 마치면 고른 좌석을 바로 확보하고 결제 화면으로 이동합니다. 회원가입 없이 비회원으로 예매할 수 있습니다."}</li>
              <li>{manualTransfer?"· 같은 카카오 계정으로 한 회차에 진행 중인 예매는 한 건만 가능합니다.":"· 같은 회차에는 본인인증 정보 기준으로 결제 전 주문을 하나만 진행할 수 있습니다."}</li>
            </ul>
          </section>

          <section aria-labelledby="steps-title" className="flex flex-col gap-3">
            <h2 id="steps-title" className="text-[0.9375rem] font-bold text-char md:text-base">
              진행 순서
            </h2>
            <ol className="grid border-t border-rule sm:grid-cols-4 sm:border-t-0">
              {(manualTransfer?["카카오 로그인","카카오 계정 확인","예매 사이트로 복귀","선택한 좌석 확인 및 예매자 정보 입력"]:STEPS).map((s, i) => (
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

          <section aria-labelledby="notes-title" className="flex flex-col gap-3">
            <h2 id="notes-title" className="text-[0.9375rem] font-bold text-char md:text-base">
              유의사항
            </h2>
            <ul className="flex flex-col gap-1.5 text-sm leading-relaxed text-char-2 md:text-[0.9375rem]">
              {(manualTransfer?["예매 내역은 동일한 카카오 계정으로 확인해 주세요.","이 인증은 실명·전화번호 본인확인이 아닙니다.","인증을 시작한 브라우저에서 진행해 주세요."]:NOTES).map((n, i) => (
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

        {/* 인증 시작 — 데스크톱 */}
        <aside aria-label="본인인증 시작" className="hidden lg:flex lg:flex-col lg:gap-5 lg:py-8 lg:pl-10">
          <h2 className="text-base font-bold text-char">{manualTransfer?"카카오 인증":"본인인증"}</h2>
          <p className="text-[0.9375rem] font-semibold text-char">
            {session ? fullFmt.format(new Date(session.startsAt)) : <span className="font-normal text-char-3">선택한 회차 없음</span>}
          </p>
          {error && (
            <p role="alert" className="border-l-2 border-char pl-3 text-sm text-char">
              {error}
            </p>
          )}
          {button}
          <p className="text-[0.8125rem] leading-relaxed text-char-3">{helper}</p>
        </aside>
      </div>

      {/* 인증 시작 — 모바일·태블릿 하단 고정 */}
      <aside
        aria-label="본인인증 시작"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-rule bg-paper/95 pb-[env(safe-area-inset-bottom,0px)] backdrop-blur lg:hidden"
      >
        <div className="mx-auto flex max-w-[77.5rem] flex-col gap-2 px-5 py-3 sm:px-8">
          {error && (
            <p role="alert" className="text-[0.8125rem] text-char">
              {error}
            </p>
          )}
          {button}
          {!hasSession || mode === "not-ready" ? <p className="text-xs text-char-3">{helper}</p> : null}
        </div>
      </aside>
    </div>
  );
}
