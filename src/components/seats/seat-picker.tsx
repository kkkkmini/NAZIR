"use client";
import { count as countStep } from "@/components/site/kpi";

import Link from "next/link";
import { quoteLaunchDiscount, isEarlyBird } from "@/shared/launch-discounts";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition } from "react";
import { holdSeatsAction } from "@/app/booking/seats/actions";
import { formatWon, fullFmt, weekdayFmt, timeFmt } from "@/components/booking/format";
import { HOLD_SIMULATIONS, type HoldSeatsResult, type HoldSimulation, type QuotaView, type SeatView } from "@/server/seats/seat-types";
import { createOrder } from "./order-api";
import { SeatLegend, SeatMap } from "./seat-map";
import { VenueSeatMap } from "./venue-seat-map";
import type { BoundCell } from "./venue/venue-layout";
import { useSeatSelection } from "./use-seat-selection";
import { useLiveSeats } from "./use-live-seats";
import { STATE_LABEL } from "@/components/booking/session-labels";
import { clearWishSeats, saveWishSeats, takeWishSeats } from "@/components/booking/wish-seats";
import { saveSelectedSessionId } from "@/components/booking/selected-session";
import { startVerification, IdentityApiError } from "@/components/identity/identity-api";
import { saveStartedPurpose } from "@/components/identity/identity-purpose";

/**
 * A3-3 좌석 선택 컨테이너: 선택 로직 + 점유 요청 + 결과 처리.
 * - 점유 성공·실패는 서버 응답으로만 정한다. 성공 응답(holdId)을 받은 뒤에만 A3-4로 이동한다.
 * - 실패 시 어떤 좌석도 점유되지 않는다(원자적). 실패 좌석을 안내하고, 서버가 최신 좌석 상태를 다시 내려주며,
 *   선택은 모두 비워 사용자가 다시 고르게 한다.
 * - readOnly(실제 공개 좌석, Step 5 연결 전): 좌석 상태·가격 조회만. 선택·확보 요청을 하지 않고, 구매 한도(quota)를
 *   추측하지 않는다. seatLimit은 회차의 1회 주문 최대 좌석 수(서버 값)만 표시한다.
 */

type Notice = { tone: "error" | "info"; title: string; body?: string; failedLabels?: string[]; action?: { href: string; label: string } };

const SIM_LABEL: Record<HoldSimulation, string> = {
  auto: "자동(현재 좌석 상태로 판단)",
  "seat-taken": "다른 고객이 먼저 확보(좌석 1개)",
  limit: "구매 가능 수 초과",
  "active-order": "같은 회차 진행 중 예매 있음",
  "identity-time": "인증 남은 시간 10분 미만",
};

type SeatPickerProps = {
  sessionId: string;
  sessionStartsAt: string;
  showTitle: string;
  seats: SeatView[];
  dev: boolean;
  /** 실제 주문 생성(POST /orders)과 실제 배치도. 없으면 [DEV] 시뮬레이션·격자 배치. */
  live?: { version: string; cells: BoundCell[] };
  /**
   * 본인인증 순서 개선(2026-12-04): 예매용 본인인증 세션이 없으면 그 사유. 이때 고른 좌석은 "희망 좌석"이며
   * 서버에 확보 요청을 보내지 않는다. 버튼은 희망 좌석을 이 탭에 기억하고 본인인증으로 보낸다.
   */
  manualTransfer?:boolean;
  identityRequired?: "missing" | "lookup-only" | "other-browser" | null;
} & ({ readOnly?: false; quota: QuotaView } | { readOnly: true; quota: null; seatLimit: number });

export function SeatPicker(props: SeatPickerProps) {
  const { sessionId, sessionStartsAt, showTitle, dev, readOnly, quota, live } = props;
  const needsIdentity = !readOnly && Boolean(live) && Boolean(props.identityRequired);
  // 실제 좌석: 5초 갱신(Q-031). 배치도·상태는 항상 최신 서버 응답 기준.
  /** 갱신 콜백은 아래 상태를 쓰므로 ref로 넘긴다(선언 순서와 무관하게 최신 함수 호출). */
  const seatsUpdateRef = useRef<((cells: BoundCell[]) => void) | null>(null);
  const liveSeats = useLiveSeats(sessionId, live?.version ?? "", live?.cells ?? [], Boolean(live), (cells) => seatsUpdateRef.current?.(cells));
  const liveCells = liveSeats.cells;
  const propSeats = props.seats;
  const seats = useMemo(() => (live ? liveCells.flatMap((c) => (c.seat ? [c.seat] : [])) : propSeats), [live, liveCells, propSeats]);
  const router = useRouter();
  const seatLimit = props.readOnly ? props.seatLimit : props.quota.seatLimit;
  // D-006(2026-12-01): 한 주문당 최대 좌석 수만 있고 누적 한도는 없다. 서버 seatLimit을 그대로 쓴다.
  const remaining = props.readOnly ? 0 : props.quota.seatLimit;
  const orderHref = (id: string) => (live ? `/booking/order?orderId=${encodeURIComponent(id)}` : `/booking/order?hold=${encodeURIComponent(id)}`);
  /** 같은 선택의 같은 시도에는 같은 Idempotency-Key(응답 유실 후 재시도해도 주문 1건). 확정 응답을 받으면 버린다. */
  const attempt = useRef<{ sig: string; key: string } | null>(null);
  const { selected, selectedIds, displayTotal: regularDisplayTotal, toggle, clear, prune, restore } = useSeatSelection(seats, remaining);

  const [discountClock,setDiscountClock] = useState(0);
  useEffect(()=>{const timer=window.setInterval(()=>setDiscountClock(Date.now()),500);return ()=>window.clearInterval(timer);},[]);
  const seatQuote = props.manualTransfer && selected.length>0 ? quoteLaunchDiscount({nowMs:discountClock,seatCount:selected.length}) : null;
  const displayTotal = seatQuote?.totalAmount ?? regularDisplayTotal;
  const benefitLabel = seatQuote?.kind === "EARLY_BIRD" ? "얼리버드 할인" : seatQuote?.kind === "GROUP" ? "다인 할인" : null;
  const priceHint = benefitLabel ? <span className="text-xs font-medium text-[#94743b]">{benefitLabel} <span className="font-normal text-char-3 line-through">{formatWon(seatQuote!.regularTotal)}</span></span> : props.manualTransfer && selected.length>0 ? <span className="text-xs text-char-2">할인 적용 시 {formatWon(selected.length*25000)}</span> : null;
  const [failedIds, setFailedIds] = useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState<Notice | null>(null);
  const [sim, setSim] = useState<HoldSimulation>("auto");
  const [pending, startTransition] = useTransition();
  const loginDialog = useRef<HTMLDialogElement>(null);
  const loginStarting = useRef(false);
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState("");

  // 성능: 좌석 확보 후 주문 확인(A3-4)으로 router.push한다. 그 경로의 정적 셸·코드를 미리 받아 둔다(주문 데이터는 받지 않음).
  useEffect(() => {
    router.prefetch(needsIdentity ? "/booking/verify" : "/booking/order");
  }, [router, needsIdentity]);

  // 인증 후 돌아오면 같은 회차의 희망 좌석을 한 번만 복원한다. 최신 서버 상태(AVAILABLE)·가격으로 다시 확인하고,
  // 바뀐 점은 알린다. 자동 확보는 하지 않는다(7분은 사용자가 "좌석 확보"를 누른 때부터).
  useEffect(() => {
    if (needsIdentity || readOnly || !live) return;
    const wish = takeWishSeats(sessionId);
    if (!wish || wish.length === 0) return;
    // 첫 화면을 그린 다음 복원한다(effect 안 동기 setState 회피).
    const t = window.setTimeout(() => {
      const now = new Map(seats.map((s) => [s.sessionSeatId, s]));
      const ok = wish.filter((w) => now.get(w.id)?.state === "AVAILABLE").slice(0, remaining);
      const gone = wish.filter((w) => !ok.includes(w));
      const repriced = ok.filter((w) => now.get(w.id)!.price !== w.price);
      restore(ok.map((w) => w.id));
      if (gone.length > 0) {
        setNotice({
          tone: "error",
          title: "본인인증 전에 고른 좌석 중 지금은 선택할 수 없는 좌석이 있습니다.",
          body: "다른 고객이 먼저 확보했거나 판매 상태가 바뀌었습니다. 나머지 좌석만 다시 선택해 두었습니다. 아직 확보되지 않았습니다.",
          failedLabels: gone.map((w) => w.label),
        });
      } else if (repriced.length > 0) {
        setNotice({ tone: "info", title: "선택한 좌석의 가격이 바뀌었습니다.", body: props.manualTransfer?"현재 가격을 확인하고 예매를 계속해 주세요.":"현재 가격으로 다시 표시했습니다. 금액을 확인한 뒤 좌석 확보를 눌러 주세요." });
      } else {
        setNotice({ tone: "info", title: props.manualTransfer?"인증 전에 고른 좌석을 다시 선택해 두었습니다.":"본인인증 전에 고른 좌석을 다시 선택해 두었습니다.", body: props.manualTransfer?"아직 확보되지 않았습니다. 예매자 정보를 입력하고 주문을 생성하면 입금 시간이 시작됩니다.":"아직 확보되지 않았습니다. 좌석 확보를 누르면 그때부터 7분 동안 좌석이 유지됩니다." });
      }
    }, 0);
    return () => window.clearTimeout(t);
    // 최초 표시 때 한 번만(좌석 갱신마다 다시 실행하지 않는다).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 갱신으로 선택한 좌석이 다른 고객에게 확보되는 등 더 이상 선택할 수 없게 되면 선택에서 빼고 알린다(나머지 선택은 유지).
  useEffect(() => {
    seatsUpdateRef.current = (cells) => {
      const now = new Map(cells.flatMap((c) => (c.seat ? [[c.seat.sessionSeatId, c.seat] as const] : [])));
      const gone = [...selectedIds].filter((id) => now.get(id)?.state !== "AVAILABLE");
      if (gone.length === 0) return;
      const labelOf = new Map(seats.map((x) => [x.sessionSeatId, x.label]));
      setNotice({
        tone: "error",
        title: "선택한 좌석 중 더 이상 선택할 수 없는 좌석이 있어 선택을 해제했습니다.",
        body: "다른 고객이 먼저 확보했거나 판매 상태가 바뀌었습니다. 나머지 선택은 그대로 두었습니다.",
        failedLabels: gone.map((id) => labelOf.get(id) ?? "좌석"),
      });
      prune(gone);
    };
  }, [selectedIds, seats, prune]);

  // 다른 화면에 다녀오면(Activity로 상태가 보존됨) 이전 선택·안내를 지운다.
  useLayoutEffect(
    () => () => {
      clear();
      setFailedIds(new Set());
      setNotice(null);
    },
    [clear],
  );

  // 확보에 실패한 좌석의 외곽선 강조는 잠시만 보여준다(좌석명은 상단 안내에 남는다).
  useEffect(() => {
    if (failedIds.size === 0) return;
    const t = window.setTimeout(() => setFailedIds(new Set()), 4000);
    return () => window.clearTimeout(t);
  }, [failedIds]);

  function onToggle(seat: SeatView) {
    const r = toggle(seat);
    if (r === "limit") {
      setNotice({ tone: "info", title: `한 주문에서는 최대 ${remaining}석까지 선택할 수 있습니다.`, body: "더 많은 좌석이 필요하면 이 주문을 마친 뒤 새로 예매할 수 있습니다." });
    } else if (notice?.tone === "info") {
      setNotice(null);
    }
  }

  async function beginKakao() {
    if (loginStarting.current || !selected.length || readOnly || !liveSeats.sellable || liveSeats.layoutError) return;
    loginStarting.current = true;
    setLoginBusy(true);
    setLoginError("");
    saveWishSeats(sessionId, selected.map(s => ({ id: s.sessionSeatId, label: s.label, price: s.price })));
    saveSelectedSessionId(sessionId);
    saveStartedPurpose("BOOKING");
    try {
      const result = await startVerification("BOOKING", true);
      window.location.assign(result.launch.url);
    } catch (error) {
      setLoginError(error instanceof IdentityApiError ? error.message : "카카오 로그인을 시작할 수 없습니다. 연결을 확인해 주세요.");
    } finally {
      loginStarting.current = false;
      setLoginBusy(false);
    }
  }

  function submit() {
    if (readOnly || selected.length === 0 || pending) return;
    if (props.manualTransfer) countStep("seats");
    if (needsIdentity && props.manualTransfer) {
      setLoginError("");
      loginDialog.current?.showModal();
      return;
    }
    if (needsIdentity) {
      // 희망 좌석만 기억하고 본인인증으로 이동한다. 서버 확보·주문 생성 없음.
      saveWishSeats(sessionId, selected.map((s) => ({ id: s.sessionSeatId, label: s.label, price: s.price })));
      saveSelectedSessionId(sessionId);
      router.push("/booking/verify");
      return;
    }
    if(props.manualTransfer){saveWishSeats(sessionId,selected.map(s=>({id:s.sessionSeatId,label:s.label,price:s.price})));router.push(`/booking/transfer?session=${encodeURIComponent(sessionId)}`);return;}
    clearWishSeats();
    const ids = selected.map((s) => s.sessionSeatId);
    const labels = new Map(seats.map((s) => [s.sessionSeatId, s.label]));
    setNotice(null);
    setFailedIds(new Set());
    startTransition(async () => {
      let result: HoldSeatsResult;
      if (live) {
        const sig = [...ids].sort().join(",");
        if (attempt.current?.sig !== sig) attempt.current = { sig, key: crypto.randomUUID() };
        result = await createOrder(sessionId, ids, attempt.current.key);
        if (result.ok || (result.code !== "NETWORK" && result.code !== "BUSY")) attempt.current = null;
      } else {
        result = await holdSeatsAction(sessionId, ids, sim);
      }
      if (result.ok) {
        router.push(orderHref(result.holdId));
        return;
      }
      // 응답을 받지 못했거나 서버가 바쁜 경우: 선택을 유지해 같은 요청(같은 키)으로 다시 시도할 수 있게 한다.
      if (result.code !== "NETWORK" && result.code !== "BUSY") clear();
      if (result.code === "SEAT_UNAVAILABLE") setFailedIds(new Set(result.unavailableSeatIds));
      setNotice(failureNotice(result, labels, orderHref));
      if (live && result.code === "SEAT_UNAVAILABLE") liveSeats.refreshNow();
    });
  }

  const noQuota = remaining <= 0;
  const liveBlocked = Boolean(live) && (!liveSeats.sellable || liveSeats.layoutError !== null);
  const when = fullFmt.format(new Date(sessionStartsAt));
  const date = new Date(sessionStartsAt);
  const shortWhen = `${new Intl.DateTimeFormat("ko-KR", {timeZone:"Asia/Seoul",month:"long",day:"numeric"}).format(date)} (${weekdayFmt.format(date)})　${timeFmt.format(date)}`;
  const prices = [...new Set(seats.map(seat => seat.price))].sort((a,b)=>a-b);
  const summaryLine =
    selected.length === 0 ? "" : selected.length === 1 ? selected[0].label : `${selected[0].label} 외 ${selected.length - 1}석`;
  // 사전 안내(서버 판단은 그대로): 진행 중 주문이 있거나, 더 고를 수 있는 좌석이 없을 때
  const preNotice: Notice | null = readOnly
    ? {
        tone: "info",
        title: "지금은 좌석 조회만 가능합니다.",
        body: "실제 예매(좌석 확보)는 아직 지원되지 않습니다. 좌석 상태와 가격만 확인할 수 있습니다.",
      }
    : live && liveSeats.layoutError
    ? { tone: "error", title: "좌석 정보가 바뀌어 좌석을 선택할 수 없습니다.", body: "좌석 배치 정보를 다시 확인해야 합니다. 페이지를 새로고침하거나 잠시 후 다시 시도해 주세요.", action: { href: `/booking/seats?session=${encodeURIComponent(sessionId)}`, label: "새로고침" } }
    : live && !liveSeats.sellable
    ? { tone: "error", title: `지금은 이 회차를 예매할 수 없습니다 (${STATE_LABEL[liveSeats.sessionStatus] ?? "판매 불가"}).`, body: "판매 상태가 바뀌었습니다. 회차를 다시 선택해 주세요.", action: { href: "/booking", label: "회차 다시 선택" } }
    : needsIdentity
    ? props.identityRequired === "lookup-only"
      ? { tone: "info", title: "예매 확인용 본인인증으로는 좌석을 확보할 수 없습니다.", body: "좌석을 고른 뒤 예매용 본인인증을 진행해 주세요. 고른 좌석은 아직 확보되지 않았습니다." }
      : props.identityRequired === "other-browser"
        ? { tone: "info", title: "본인인증을 진행한 브라우저에서만 좌석을 확보할 수 있습니다.", body: "좌석을 고른 뒤 이 브라우저에서 다시 본인인증해 주세요." }
        : null
    : quota?.activeOrderId
    ? {
        tone: "info",
        title: "이 회차에 진행 중인 예매가 있습니다.",
        body: "같은 회차에는 진행 중인 예매가 1건만 있을 수 있습니다. 진행 중인 예매를 결제하거나 취소한 뒤 새로 예매해 주세요.",
        action: { href: orderHref(quota!.activeOrderId!), label: "진행 중인 예매 보기" },
      }
    : noQuota
      ? { tone: "info", title: "지금은 이 회차의 좌석을 선택할 수 없습니다.", body: "회차를 다시 선택해 주세요." }
      : null;

  const holdButton = (size: "lg" | "sm") =>
    readOnly ? (
      <button
        type="button"
        disabled
        data-action="hold-unavailable"
        className={
          "shrink-0 cursor-not-allowed rounded-[0.25rem] bg-wash font-semibold text-char-3 " +
          (size === "lg" ? "min-h-[3.25rem] w-full px-6 text-base" : "min-h-12 px-6 text-[0.9375rem]")
        }
      >
        예매 준비 중
      </button>
    ) : (
    <button
      type="button"
      onClick={submit}
      disabled={selected.length === 0 || pending || liveBlocked}
      aria-busy={pending}
      data-action={needsIdentity ? "verify-then-hold" : "hold"}
      className={
        "shrink-0 rounded-[0.25rem] bg-btn font-semibold text-white transition-colors hover:bg-btn-hover disabled:cursor-not-allowed disabled:bg-wash disabled:text-char-3 " +
        (size === "lg" ? "min-h-[3.25rem] w-full px-6 text-base" : "min-h-12 px-6 text-[0.9375rem]")
      }
    >
      {props.manualTransfer?(size === "sm" ? "예매하기 →" : "선택한 좌석 예매하기"):needsIdentity ? "본인인증하고 좌석 확보" : pending ? "좌석 확보 중…" : "좌석 확보"}
      {dev && !pending && <span className="ml-2 rounded-sm bg-white/15 px-1.5 py-0.5 text-[0.6rem] font-semibold tracking-wider">DEV</span>}
    </button>
    );

  return (
    <div className="pb-[calc(8rem+env(safe-area-inset-bottom,0px))] lg:pb-0">
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_21rem] lg:border-t-2 lg:border-char">
        {/* 좌석 배치 */}
        <div className="flex min-w-0 flex-col gap-3 md:gap-5 lg:border-r lg:border-rule lg:py-8 lg:pr-12">
          <div className="flex flex-col gap-1 border-b border-rule pb-3 lg:pb-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                <span className="hidden text-[0.9375rem] font-bold text-char md:inline md:text-base">{showTitle}</span>
                <span className="text-base font-bold tabular-nums text-char md:text-base">{shortWhen}</span>
                {dev && <span className="text-[0.625rem] font-semibold tracking-wider text-char-3">[DEV]</span>}
              </p>
              <Link href="/booking" className="shrink-0 text-[0.8125rem] text-char-3 underline underline-offset-4 hover:text-char">
                회차 변경
              </Link>
            </div>
            <p className="text-[0.8125rem] text-char-3">
              {readOnly ? (
                <>1회 주문 최대 {seatLimit}석 · 지금은 좌석 조회만 가능합니다</>
              ) : (
                <>
                  {props.manualTransfer ? (isEarlyBird(discountClock) ? "얼리버드 20,000원 · " : "25,000원부터 · ") : prices.length === 1 ? `전석 ${formatWon(prices[0])} · ` : prices.length > 1 ? `${formatWon(prices[0])} ~ ${formatWon(prices[prices.length - 1])} · ` : ""}최대 {seatLimit}석
                </>
              )}
            </p>
          </div>

          {notice && <NoticeBox notice={notice} />}
          {(!notice || (live && (liveBlocked))) && preNotice && <NoticeBox notice={preNotice} />}
          {live && liveSeats.problem && <RefreshStatus updatedAt={liveSeats.updatedAt} problem={liveSeats.problem} />}

          {!live && <SeatLegend compact />}
          {live ? (
            <VenueSeatMap version={live.version} cells={live.cells} selectedIds={selectedIds} failedIds={failedIds} onToggle={onToggle} disabled={pending || noQuota || liveBlocked || Boolean(quota?.activeOrderId)} />
          ) : (
            <SeatMap seats={seats} selectedIds={selectedIds} failedIds={failedIds} onToggle={onToggle} disabled={pending || noQuota} dev={dev} />
          )}

          {live && !liveSeats.problem && <RefreshStatus updatedAt={liveSeats.updatedAt} problem={null} />}
          <details className="group border-t border-rule pt-3 lg:hidden"><summary className="cursor-pointer text-sm font-semibold text-char-2">좌석 선택 및 입금 안내</summary><ul className="mt-3 flex flex-col gap-1 text-[0.8125rem] leading-relaxed text-char-3">
            {props.manualTransfer && <li>· 주문을 생성하기 전에는 좌석이 확보되지 않습니다.</li>}
            <li>{props.manualTransfer?"· 주문 생성 후 10분 이내에 입금해 주세요.":"· 좌석 확보를 누르면 선택한 좌석 전체를 7분간 확보합니다."}</li>
            <li>· 한 좌석이라도 확보할 수 없으면 모두 확보되지 않습니다.</li>
            <li>{props.manualTransfer?"· 주문 생성 전까지 좌석을 변경할 수 있습니다.":"· 확보 후에는 좌석을 바꿀 수 없으며, 취소 후 다시 예매해야 합니다."}</li>
          </ul></details>

          {dev && (
            <details className="group border-y border-dashed border-char-3/40 py-3 text-sm" data-dev-panel>
              <summary className="cursor-pointer list-none text-[0.8125rem] font-semibold text-char-2">
                <span className="mr-1 inline-block transition-transform group-open:rotate-90">›</span> [DEV] 좌석 확보 응답 — 실제 확보가 아닙니다
              </summary>
              <label className="mt-3 flex flex-col gap-1 text-xs text-char-3 sm:max-w-xs">
                확보 응답
                <SimSelect value={sim} onChange={setSim} />
              </label>
            </details>
          )}
        </div>

        {/* 선택 요약 — 데스크톱 */}
        <aside aria-label="선택한 좌석" className="hidden lg:block lg:pl-10">
          <div className="flex flex-col gap-5 lg:sticky lg:top-22 lg:py-8">
            <div className="flex items-baseline justify-between">
              <h2 className="text-base font-bold text-char">선택 좌석</h2>
              <p className="text-[0.8125rem] tabular-nums text-char-3" data-selected-count>
                {readOnly ? (
                  "조회 전용"
                ) : (
                  <>
                    <strong className="font-semibold text-char">{selected.length}</strong> / 최대 {remaining}석
                  </>
                )}
              </p>
            </div>
            <p className="text-[0.8125rem] text-char-2">
              {showTitle} · <span className="tabular-nums">{when}</span>
            </p>
            <div className="border-y border-rule">
              {selected.length === 0 ? (
                <p className="py-6 text-center text-sm text-char-3">{readOnly ? "지금은 좌석 조회만 가능합니다." : "좌석을 선택해 주세요."}</p>
              ) : (
                <ul className="flex flex-col py-1.5 text-[0.9375rem]" data-selected-list>
                  {selected.map((s) => (
                    <li key={s.sessionSeatId} className="flex justify-between gap-4 py-2 tabular-nums">
                      <span className="text-char">{s.label}</span>
                      <span className="text-char-2">{formatWon(seatQuote?.unitPrice ?? s.price)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {!readOnly && (
            <p className="flex items-baseline justify-between tabular-nums">
              <span className="text-sm text-char-2">총 금액</span>
              <span className="flex items-baseline gap-1.5">
                <span className="text-xl font-bold text-char" data-total>
                  {formatWon(displayTotal)}
                </span>
                {dev && <span className="text-[0.625rem] font-semibold text-char-3">[DEV]</span>}
              </span>
            </p>
            )}
            {priceHint}
            {holdButton("lg")}
            <ul className="flex flex-col gap-1 text-[0.8125rem] leading-relaxed text-char-3">
              <li>{props.manualTransfer?"· 주문 생성 후 10분 이내에 입금해 주세요.":"· 좌석 확보를 누르면 선택한 좌석 전체를 7분간 확보합니다."}</li>
              <li>· 한 좌석이라도 확보할 수 없으면 모두 확보되지 않습니다.</li>
              <li>{props.manualTransfer?"· 주문 생성 전까지 좌석을 변경할 수 있습니다.":"· 확보 후에는 좌석을 바꿀 수 없으며, 취소 후 다시 예매해야 합니다."}</li>
            </ul>
          </div>
        </aside>
      </div>

      {/* 선택 요약 — 모바일·태블릿 하단 바. 좌석을 하나 이상 선택했을 때만 나타난다. */}
      <aside
        aria-label="선택한 좌석"
        aria-hidden={readOnly || undefined}
        inert={readOnly || undefined}
        className={
          "fixed inset-x-0 bottom-0 z-30 border-t border-rule bg-paper/95 pb-[env(safe-area-inset-bottom,0px)] backdrop-blur transition-[transform,visibility] duration-200 motion-reduce:transition-none lg:hidden " +
          (readOnly ? "hidden" : "visible translate-y-0")
        }
      >
        <div className="mx-auto flex max-w-[77.5rem] items-center gap-4 px-5 py-3 sm:px-8">
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs text-char-3">
              {selected.length === 0 ? "0석 선택" : `${selected.length}석 · ${summaryLine}`}
            </p>
            <p className="flex items-baseline gap-1.5 tabular-nums">
              <span className="text-lg font-bold text-char">{formatWon(displayTotal)}</span>
              {dev && <span className="text-[0.6rem] font-semibold text-char-3">[DEV]</span>}
            </p>
            {priceHint}
          </div>
          {holdButton("sm")}
        </div>
      </aside>
      {props.manualTransfer && needsIdentity && <dialog ref={loginDialog} aria-labelledby="seat-login-title" className="fixed inset-x-0 bottom-0 top-auto m-0 w-full max-w-none rounded-t-xl border border-rule bg-paper p-6 text-char shadow-[0_8px_32px_rgba(0,0,0,0.12),0_2px_8px_rgba(0,0,0,0.06)] backdrop:bg-black/45 sm:inset-0 sm:m-auto sm:h-fit sm:max-w-md sm:rounded-lg" onCancel={event => { if (loginStarting.current) event.preventDefault(); }}>
        <div className="flex items-start justify-between gap-3">
          <p className="text-xs font-semibold tracking-[0.16em] text-char-3">NAZIR · 예매</p>
          <button type="button" aria-label="로그인 안내 닫기" disabled={loginBusy} onClick={() => loginDialog.current?.close()} className="grid min-h-11 min-w-11 -mr-2 -mt-2 place-items-center text-xl text-char-2">×</button>
        </div>
        <h2 id="seat-login-title" className="mb-2 text-xl font-bold tracking-tight">예매를 계속해 주세요.</h2>
        <p className="text-sm leading-relaxed text-char-2">카카오 계정으로 로그인하면 예매를 이어가고 나중에 티켓을 확인할 수 있습니다.</p>
        <div className="my-5 grid gap-2 border-y border-rule py-4 text-sm">
          <p className="font-semibold">{when}</p>
          <p className="break-words text-char-2">{selected.map(s => s.label).join(", ") || "선택한 좌석이 변경되었습니다."}</p>
          <div className="flex items-baseline justify-between gap-2"><span className="text-char-3">{selected.length}석</span><strong className="text-lg tabular-nums">{formatWon(displayTotal)}</strong></div>{priceHint}
        </div>
        {loginError && <p role="alert" className="mb-3 text-sm text-red-700">{loginError}</p>}
        <button type="button" data-action="kakao-login-modal" disabled={loginBusy || !selected.length || liveBlocked} onClick={() => void beginKakao()} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-[0.25rem] bg-[#FEE500] px-4 text-sm font-semibold text-[#191600] disabled:opacity-50">
          <svg aria-hidden viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor"><path d="M12 3C6.5 3 2 6.4 2 10.6c0 2.7 1.8 5.1 4.6 6.5L5.4 21l4.7-3c.6.1 1.2.2 1.9.2 5.5 0 10-3.4 10-7.6S17.5 3 12 3Z"/></svg>
          {loginBusy ? "카카오 연결 중…" : "카카오 로그인하고 계속"}
        </button>
        <p className="mt-3 text-center text-xs leading-relaxed text-char-3">주문 생성 전까지 좌석은 확보되지 않습니다.</p>
        <p className="mt-1 text-center text-xs text-char-3">카카오 로그인 후 선택한 좌석을 다시 확인합니다.</p>
      </dialog>}
    </div>
  );
}

function RefreshStatus({ updatedAt, problem }: { updatedAt: number | null; problem: null | "network" | "rate-limited" }) {
  const t = updatedAt === null ? "페이지 열람 시점" : new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(new Date(updatedAt));
  return (
    <p className="text-xs text-char-3" aria-live="polite" data-refresh={problem ?? "ok"}>
      {problem === null
        ? <>좌석 상태는 자동으로 갱신됩니다 · {t} 기준</>
        : problem === "rate-limited"
          ? <>요청이 많아 좌석 갱신을 잠시 늦추고 있습니다 · {t} 기준 상태</>
          : <>연결이 불안정해 좌석 상태를 갱신하지 못했습니다 · {t} 기준 상태. 좌석 확보 시 서버가 다시 확인합니다.</>}
    </p>
  );
}

function SimSelect({ value, onChange }: { value: HoldSimulation; onChange: (v: HoldSimulation) => void }) {
  return (
    <select
      data-dev-sim
      value={value}
      onChange={(e) => onChange(e.target.value as HoldSimulation)}
      className="rounded-[0.25rem] border border-rule bg-paper px-2 py-2 text-sm text-char"
    >
      {HOLD_SIMULATIONS.map((s) => (
        <option key={s} value={s}>
          {SIM_LABEL[s]}
        </option>
      ))}
    </select>
  );
}

function failureNotice(r: Exclude<HoldSeatsResult, { ok: true }>, labels: Map<string, string>, orderHref: (id: string) => string): Notice {
  switch (r.code) {
    case "SEAT_UNAVAILABLE":
      return {
        tone: "error",
        title: "선택한 좌석 중 확보할 수 없는 좌석이 있어 좌석을 확보하지 못했습니다.",
        body: "어떤 좌석도 확보되지 않았습니다. 최신 좌석 상태를 다시 불러왔으니 좌석을 다시 선택해 주세요.",
        failedLabels: r.unavailableSeatIds.map((id) => labels.get(id) ?? id),
      };
    case "PURCHASE_LIMIT_EXCEEDED":
      return { tone: "error", title: `한 주문에서 예매할 수 있는 좌석은 ${r.remaining}석입니다.`, body: "좌석이 확보되지 않았습니다. 좌석 수를 줄여 다시 선택해 주세요." };
    case "ACTIVE_ORDER_EXISTS":
      return {
        tone: "error",
        title: "같은 회차에 진행 중인 예매가 있습니다.",
        body: "새 좌석은 확보되지 않았습니다. 진행 중인 예매를 먼저 확인해 주세요.",
        action: r.activeOrderId ? { href: orderHref(r.activeOrderId), label: "진행 중인 예매 보기" } : { href: "/orders", label: "예매 확인" },
      };
    case "IDENTITY_SESSION_TIME_INSUFFICIENT":
      return {
        tone: "error",
        title: "본인인증 남은 시간이 부족해 좌석을 확보할 수 없습니다.",
        body: "좌석이 확보되지 않았습니다. 본인인증을 다시 진행한 뒤 좌석을 선택해 주세요.",
        action: { href: "/booking/verify", label: "다시 인증하기" },
      };
    case "NOT_AVAILABLE":
      return { tone: "error", title: "지금은 좌석을 확보할 수 없습니다.", body: "좌석 선택 기능을 준비하고 있습니다." };
    case "IDENTITY_SESSION_REQUIRED":
      return {
        tone: "error",
        title: "본인인증이 만료되었거나 확인되지 않았습니다.",
        body: "좌석이 확보되지 않았습니다. 본인인증을 다시 진행한 뒤 좌석을 선택해 주세요.",
        action: { href: "/booking/verify", label: "다시 인증하기" },
      };
    case "SALES_NOT_OPEN":
      return { tone: "error", title: "지금은 이 회차를 예매할 수 없습니다.", body: "판매 상태가 바뀌었을 수 있습니다. 회차를 다시 선택해 주세요.", action: { href: "/booking", label: "회차 다시 선택" } };
    case "ORDER_CREATION_LIMITED":
      return {
        tone: "error",
        title: "짧은 시간에 예매 요청이 많아 지금은 좌석을 확보할 수 없습니다.",
        body: r.retryAfterSec ? `약 ${Math.max(1, Math.ceil(r.retryAfterSec / 60))}분 뒤에 다시 시도해 주세요.` : "잠시 후 다시 시도해 주세요.",
      };
    case "BUSY":
      return { tone: "error", title: "요청이 많아 처리하지 못했습니다.", body: "좌석 선택은 그대로 두었습니다. 잠시 후 좌석 확보를 다시 눌러 주세요." };
    case "NETWORK":
      return { tone: "error", title: "네트워크 연결을 확인해 주세요.", body: "좌석 선택은 그대로 두었습니다. 연결을 확인한 뒤 좌석 확보를 다시 눌러 주세요. 같은 요청으로 처리되어 주문이 중복되지 않습니다." };
    case "INVALID_REQUEST":
      return { tone: "error", title: "요청을 처리하지 못했습니다.", body: "회차를 다시 선택해 주세요.", action: { href: "/booking", label: "회차 다시 선택" } };
  }
}

function NoticeBox({ notice }: { notice: Notice }) {
  const err = notice.tone === "error";
  return (
    <div
      role={err ? "alert" : "status"}
      data-notice={notice.tone}
      className={"flex flex-col gap-1.5 px-4 py-3 text-sm " + (err ? "border-t border-rule" : "border-t border-rule")}
    >
      <p className="font-semibold text-char">{notice.title}</p>
      {notice.failedLabels && notice.failedLabels.length > 0 && (
        <p className="text-char" data-failed-seats>
          확보하지 못한 좌석: {notice.failedLabels.join(", ")}
        </p>
      )}
      {notice.body && <p className="text-char-2">{notice.body}</p>}
      {notice.action && (
        <Link href={notice.action.href} className="mt-0.5 self-start text-sm font-medium text-char underline underline-offset-4">
          {notice.action.label}
        </Link>
      )}
    </div>
  );
}
