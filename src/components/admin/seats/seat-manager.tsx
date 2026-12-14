"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useServerCountdown, formatMmSs } from "@/components/order/use-server-countdown";
import { adminClient } from "../api/client";
import { HoldCountdown } from "../ui/hold-countdown";
import { useAdminApi, useAdminEnv, useOps } from "../api/context";
import { MoveSeatDialog } from "../orders/booking-actions";
import type { AdminSeat } from "../api/types";
import { describeError } from "../model/errors";
import { formatDateTime, formatSessionTime, formatWon, UUID_RE } from "../model/format";
import { SALES_STATUS, TICKET_STATUS, ORDER_STATUS } from "../model/labels";
import { canChangeSeat, seatBookingSummary, runSeatBatch, SEAT_BATCH_MAX, seatCounts, seatName, seatView, summarizeResults, type SeatOp, type SeatOpResult, type SeatView } from "../model/seats";
import { useAdminSession } from "../shell/session";
import { useAsync, useMutation } from "../ui/hooks";
import Link from "../ui/link";
import { Callout, ConfirmDialog, EmptyState, ErrorState, freshLabel, LoadingBlock, PageHeader, ReasonField, StaleNotice, StatusBadge, useToast } from "../ui/primitives";
import { useQueryState } from "../ui/query-state";
import { useSessionDirectory } from "../ui/sessions";
import { BIND_FAILURE_TEXT, bindLayout } from "../venue/layout";
import { SeatLegend, SeatRowsFallback, VenueMap, VIEW_LABEL } from "./venue-map";
import { FieldAllocationDialog, FieldAllocationInfo, canWalkInToday, type FieldAction } from "./field-allocation";

/**
 * 좌석 관리 — 실제 공연장 배치도가 화면의 중심.
 * 회차 탭 → 상태별 좌석 수(누르면 강조) → 배치도에서 선택(열 이름으로 한 열 선택) → 하단 작업 막대에서 차단/판매 개방 →
 * 좌석별 결과 + 서버 재조회로 성공 확인.
 */
/** 결과 시각 기록용(렌더 밖 이벤트 처리에서만 호출). */
const clock = () => Date.now();

export function SeatManager({ manualTransfer = false }: { manualTransfer?: boolean } = {}) {
  const q = useQueryState();
  const raw = q.get("session");
  const dir = useSessionDirectory();
  const requested = UUID_RE.test(raw) ? raw.toLowerCase() : null;
  const sessionId = requested ?? dir.sessions[0]?.id ?? null;
  // R41: 예매 상세 → '배치도에서 보기'. 주문 ID(개인정보 아님)로 현재 유효 좌석을 조회해 선택만 한다(변경 작업 없음).
  const orderParam = q.get("order");
  const orderId = requested && UUID_RE.test(orderParam) ? orderParam.toLowerCase() : null;

  return (
    <>
      <PageHeader title="좌석 관리" description="회차별 좌석 현황과 예매를 확인하고 판매 가능 좌석을 관리합니다." />
      {dir.status === "error" && !dir.data ? (
        <ErrorState error={dir.error} onRetry={dir.reload} title="회차 목록을 불러오지 못했습니다" />
      ) : (
        <SessionPicker sessions={dir.sessions} loading={!dir.data} value={sessionId} onChange={(id) => q.set({ session: id, order: null })} />
      )}
      {sessionId ? (
        <SessionSeats key={`${sessionId}:${orderId ?? ""}`} sessionId={sessionId} orderId={orderId} onChanged={dir.reload} manualTransfer={manualTransfer} displayStatus={dir.byId.get(sessionId)?.status} />
      ) : dir.data ? (
        <EmptyState title="표시할 회차가 없습니다">공개된 공연의 회차가 없습니다.</EmptyState>
      ) : (
        <LoadingBlock label="좌석을 불러오는 중…" />
      )}
    </>
  );
}

/** 현재 유효한 티켓 또는 아직 유효한 주문의 임시 점유. */
export function bookingSeatIds(order: { sessionId: string; status?: string; holdExpiresAt?: string|null; serverNow?: string; paymentMode?:string; depositReportedAt?:string|null; items: { sessionSeatId: string; ticketStatus: string | null; holdStatus?: string|null }[] }, sessionId: string, seatIds: Set<string>): string[] | null {
  if (order.sessionId !== sessionId) return null;
  const pending=order.status==="PENDING"&&!!order.holdExpiresAt&&!!order.serverNow&&Date.parse(order.holdExpiresAt)>Date.parse(order.serverNow);
  const confirming=order.status==="PAYMENT_CONFIRMING"||order.status==="PAYMENT_UNKNOWN"||(order.status==="PENDING"&&order.paymentMode==="MANUAL_TRANSFER"&&!!order.depositReportedAt);
  return order.items.filter((i) => seatIds.has(i.sessionSeatId)&&(i.ticketStatus==="ISSUED"||i.ticketStatus==="USED"||(i.ticketStatus===null&&((pending&&i.holdStatus==="ACTIVE")||(confirming&&i.holdStatus==="CONFIRMING"))))).map(i=>i.sessionSeatId);
}

function SessionSeats({ sessionId, orderId, onChanged, manualTransfer, displayStatus }: { sessionId: string; orderId: string | null; onChanged: () => void; manualTransfer: boolean; displayStatus?: string }) {
  const api = useAdminApi();
  const env = useAdminEnv();
  const ops = useOps();
  const { can } = useAdminSession();
  const toast = useToast();
  const [reason, setReason] = useState("");
  const [fieldAction,setFieldAction]=useState<FieldAction|null>(null);
  const [moving, setMoving] = useState<{ orderItemId: string; fromLabel: string; price: string; target?: string; pick?: boolean } | null>(null);
  const data = useAsync(async () => {
    const [seats, version] = await Promise.all([api.sessionSeats(sessionId), api.seatMapVersion(sessionId).catch(() => null)]);
    return { ...seats, version };
  }, [sessionId]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [focus, setFocus] = useState<string | null>(null);
  const [op, setOp] = useState<SeatOp | null>(null);
  const [results, setResults] = useState<{ op: SeatOp; list: SeatOpResult[]; at: number } | null>(null);
  const [salesTarget, setSalesTarget] = useState<"PAUSED" | "ON_SALE" | null>(null);
  const [salesNotice, setSalesNotice] = useState<{ target: "PAUSED" | "ON_SALE"; at: number } | null>(null);
  const saleChange = useMutation((target: "PAUSED" | "ON_SALE") => adminClient().request("/admin/manual-transfer/sales", { method: "POST", body: { sessionId, salesStatus: target } }));
  const [filter, setFilter] = useState<SeatView | "ALL">("ALL");
  const booking = useAsync(() => (orderId ? api.order(orderId) : Promise.resolve(null)), [orderId]);
  const [applied, setApplied] = useState<string | null>(null);
  useEffect(()=>{if(env.mode!=="live")return;const timer=window.setInterval(()=>{if(document.visibilityState==="visible"){data.reload();if(orderId)booking.reload();}},5000);return ()=>window.clearInterval(timer);},[env.mode,data.reload,booking.reload,orderId]);

  const seats = useMemo(() => data.data?.seats ?? [], [data.data]);
  const binding = useMemo(() => (data.data ? bindLayout(data.data.version, seats) : null), [data.data, seats]);
  const counts = useMemo(() => seatCounts(seats), [seats]);
  const byId = useMemo(() => new Map(seats.map((s) => [s.id, s])), [seats]);
  const chosen = [...selected].map((id) => byId.get(id)).filter((s): s is AdminSeat => !!s);
  const blockable = chosen.filter((s) => canChangeSeat(s, "BLOCK").ok);
  const closed = displayStatus === "CLOSED" || displayStatus === "CANCELED";
  const saleOpen = data.data?.session.salesStatus === "ON_SALE" && !closed && displayStatus !== "UPCOMING";
  const unblockable = chosen.filter((s) => saleOpen && canChangeSeat(s, "UNBLOCK").ok);
  // 상세 대상은 선택 목록에서만 파생한다(R26): 포커스 좌석이 선택돼 있으면 그 좌석, 아니면 마지막으로 선택한 좌석, 선택이 없으면 없음.
  const detailId = focus && selected.has(focus) ? focus : ([...selected].at(-1) ?? null);
  const focused = detailId ? (byId.get(detailId) ?? null) : null;
  const stale = data.stale || data.status === "loading";
  const panelOpen = selected.size > 0 || !!moving?.pick;
  const resultReady = !!results && data.status === "ready" && (data.updatedAt ?? 0) >= results.at;
  const resultVerified = !!results && resultReady && results.list.every(r => r.ok && byId.get(r.seatId)?.status === (results.op === "BLOCK" ? "BLOCKED" : "AVAILABLE"));
  const salesVerified = !!salesNotice && data.status === "ready" && (data.updatedAt ?? 0) >= salesNotice.at && data.data?.session.salesStatus === salesNotice.target;
  useEffect(() => { if (!resultVerified) return; const t = window.setTimeout(() => setResults(null), 3000); return () => window.clearTimeout(t); }, [results, resultVerified]);
  useEffect(() => { if (!salesVerified) return; const t = window.setTimeout(() => setSalesNotice(null), 3000); return () => window.clearTimeout(t); }, [salesNotice, salesVerified]);

  // 두 모드 모두 작업 사유를 전달한다.
  const batch = useMutation((kind: SeatOp, targets: AdminSeat[], why: string) =>
    runSeatBatch(targets, (id) => (ops ? ops.changeSeat(id, kind, why) : kind === "BLOCK" ? api.blockSeat(id,why) : api.unblockSeat(id,why)), (error) => { const code = (error as { reason?: string } | null)?.reason; return code === "SALES_NOT_OPEN" ? "회차 판매가 중지되었거나 마감되었습니다." : code === "RESERVE_NOT_APPROVED" ? "판매 개방 승인이 없는 좌석입니다." : describeError(error); }),
  );

  if (data.status === "error" && !data.data) return <ErrorState error={data.error} onRetry={data.reload} title="좌석을 불러오지 못했습니다" />;
  if (!data.data) return <LoadingBlock label="좌석을 불러오는 중…" />;
  const { session } = data.data;
  const targets = op === "BLOCK" ? blockable : unblockable;
  // 실서버는 예비 사석을 따로 표시하지 않는다 — 사석 칸은 서버가 구분해 줄 때(데모)만 보인다.
  const views: SeatView[] = ["AVAILABLE", "HELD", "SOLD", "RESERVE", "BLOCKED", ...(counts.INVITATION>0||filter==="INVITATION"?["INVITATION" as const]:[])];
  const fieldEnabled=manualTransfer&&env.mode==="live"&&can("SEAT_UNBLOCK");
  const fieldSelection=chosen.length>0&&chosen.length===selected.size&&chosen.length<=10&&chosen.every(s=>!s.fieldKind&&!s.hasLiveHold);
  const beforeStart=!!data.data.serverNow&&Date.parse(data.data.serverNow)<Date.parse(session.startsAt)&&session.salesStatus!=="CANCELED";
  const invitationEligible=beforeStart&&fieldSelection&&chosen.every(s=>s.status==="AVAILABLE"||s.blockKind==="APPROVED_RESERVE");
  const walkInEligible=fieldSelection&&chosen.every(s=>s.status==="AVAILABLE");
  const walkInToday=canWalkInToday(session.startsAt,data.data.serverNow)&&session.salesStatus!=="CANCELED";
  const invitationGroup=beforeStart&&chosen.length>0&&chosen.every(s=>s.fieldKind==="INVITATION"&&s.fieldGroupId===chosen[0].fieldGroupId);
  const wholeGroup=invitationGroup&&seats.filter(s=>s.fieldGroupId===chosen[0].fieldGroupId).length===chosen.length;
  const reserveTargets = targets.filter((s) => s.reserve === true || s.blockKind==="APPROVED_RESERVE").length;
  const pick = booking.data && orderId ? bookingSeatIds(booking.data, sessionId, new Set(byId.keys())) : null;
  // 한 번만 적용: 이후 운영자가 해제·재선택해도 다시 덮어쓰지 않는다(비동기 재등장 방지).
  if (data.status === "ready" && booking.status === "ready" && booking.data && orderId && applied !== orderId) {
    setApplied(orderId);
    if (pick && pick.length > 0) {
      setSelected(new Set(pick));
      setFocus(pick[0]);
    }
  }

  function toggle(seat: AdminSeat) {
    if (moving?.pick) {
      if (seatView(seat) === "AVAILABLE" && seat.price === moving.price) setMoving({ ...moving, target: seat.id, pick: false });
      else toast("판매 가능한 같은 가격 좌석을 선택하세요.", "red");
      return;
    }
    const removing = selected.has(seat.id);
    setFocus(removing ? null : seat.id);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(seat.id)) next.delete(seat.id);
      else if (next.size < SEAT_BATCH_MAX) next.add(seat.id);
      else toast(`한 번에 최대 ${SEAT_BATCH_MAX}석까지 선택할 수 있습니다.`, "red");
      return next;
    });
  }
  function selectMany(list: AdminSeat[]) {
    setSelected((prev) => {
      const allIn = list.length > 0 && list.every((s) => prev.has(s.id));
      const next = new Set(prev);
      if (allIn) for (const s of list) next.delete(s.id);
      else
        for (const s of list) {
          if (next.size >= SEAT_BATCH_MAX) {
            toast(`한 번에 최대 ${SEAT_BATCH_MAX}석까지 선택할 수 있습니다.`, "red");
            break;
          }
          next.add(s.id);
        }
      return next;
    });
  }
  function clearAll() {
    setSelected(new Set());
    setFocus(null);
    setMoving(null);
  }
  const matching = (v: SeatView | "ALL") => (v === "ALL" ? seats : seats.filter((s) => seatView(s) === v));

  return (
    <>
      <div className="adm-row adm-seat-session-toolbar" style={{ marginBottom: 12 }}>
        <strong style={{ fontSize: 15 }}>{formatSessionTime(session.startsAt)}</strong>
        <StatusBadge map={SALES_STATUS} value={closed ? displayStatus! : session.salesStatus} />
        <span className="adm-spacer" />
        <div className="adm-seat-session-actions">
        {manualTransfer && can("SALES_CONTROL") && !closed && ["ON_SALE", "PAUSED"].includes(session.salesStatus) && <button type="button" className="adm-btn adm-seat-sales-action" data-paused={session.salesStatus === "PAUSED"} disabled={stale || saleChange.busy} onClick={() => { saleChange.reset(); setSalesTarget(session.salesStatus === "PAUSED" ? "ON_SALE" : "PAUSED"); }}><svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{session.salesStatus === "PAUSED" ? <path d="M5 3.5 12 8l-7 4.5z" /> : <><circle cx="8" cy="8" r="6.25" /><path d="M6.25 5.75v4.5m3.5-4.5v4.5" /></>}</svg>{session.salesStatus === "PAUSED" ? "판매 재개" : "판매 중지"}</button>}
        <span className="adm-fresh">{data.status === "loading" ? "다시 조회 중…" : freshLabel(data.updatedAt)}</span>
        <button type="button" className="adm-btn adm-seat-refresh" onClick={() => { data.reload(); onChanged(); }} disabled={data.status === "loading"} aria-label="좌석 현황 새로고침" title="새로고침" aria-busy={data.status === "loading"}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2 6.3M20 4v7h-7" /></svg>
        </button>
        </div>
      </div>
      <StaleNotice state={data} onRetry={data.reload} what="좌석 상태" />
      {orderId && booking.data && (
        <div className="adm-from-booking" role="status">
          <span>
            예매 <b className="mono">{booking.data.orderNumber}</b>{" "}
            {pick === null
              ? "— 이 회차의 예매가 아니어서 좌석을 선택하지 않았습니다."
              : pick.length === 0
                ? "— 현재 유효한 점유 또는 발권 좌석이 없습니다(만료·취소·환불 등)."
                : `— 현재 유효 좌석 ${pick.length}석`}
          </span>
          <Link className="adm-link" href={`/admin/orders/${orderId}?from=${encodeURIComponent(`/admin/seats?session=${sessionId}&order=${orderId}`)}`}>
            ← 예매 상세로
          </Link>
        </div>
      )}
      {orderId && booking.status === "error" && !booking.data && <p role="alert" className="muted">예매 좌석을 불러오지 못해 자동 선택하지 않았습니다.</p>}
      {session.salesStatus === "PAUSED" && <p className="muted" style={{ fontSize: 13 }}>신규 예매만 일시 중지되었습니다. 기존 예매와 티켓은 유지됩니다.</p>}
      {salesTarget && <ConfirmDialog key={salesTarget} title={salesTarget === "PAUSED" ? "이 회차의 판매를 중지할까요?" : "이 회차의 판매를 재개할까요?"} description={`${formatSessionTime(session.startsAt)} 회차의 신규 예매만 ${salesTarget === "PAUSED" ? "중지" : "재개"}합니다. 기존 예매와 티켓은 유지됩니다.`} confirmLabel={salesTarget === "PAUSED" ? "판매 중지" : "판매 재개"} confirmPhrase={salesTarget === "PAUSED" ? "판매 중지" : undefined} confirmDisabled={stale || closed || session.salesStatus !== (salesTarget === "PAUSED" ? "ON_SALE" : "PAUSED")} tone={salesTarget === "PAUSED" ? "danger" : "primary"} busy={saleChange.busy} error={saleChange.error} onClose={() => setSalesTarget(null)} onConfirm={async () => { const target = salesTarget; if (stale || closed || session.salesStatus !== (target === "PAUSED" ? "ON_SALE" : "PAUSED")) return; const r = await saleChange.run(target); if (!r.ok) return; setSalesTarget(null); setSalesNotice({ target, at: clock() }); data.reload(); onChanged(); }} /> }

      <div className="adm-seat-counts" role="group" aria-label="상태별 강조 — 좌석 작업과 무관하게 배치도에서 해당 상태만 강조">
        <button type="button" className="adm-seat-count" aria-pressed={filter === "ALL"} onClick={() => setFilter("ALL")}>
          <span>전체</span>
          <b>{counts.total}</b>
        </button>
        {views.map((v) => (
          <button key={v} type="button" className="adm-seat-count" aria-pressed={filter === v} onClick={() => setFilter(v)}>
            <span>{SHORT_LABEL[v]}</span>
            <b>{counts[v]}</b>
          </button>
        ))}
      </div>

      {(results || salesNotice) && <div className="adm-seat-notices">
        {results && <ResultSummary results={results} byId={byId} verified={resultVerified} reloading={data.status === "loading"} onClose={() => setResults(null)} />}
        {salesNotice && <div className="adm-seat-notice" role="status"><span>{salesVerified ? (salesNotice.target === "PAUSED" ? "신규 예매를 일시 중지했습니다." : "판매 설정을 재개했습니다.") : data.status === "loading" ? "회차 판매 상태 확인 중…" : "판매 상태를 확인하지 못했습니다. 새로고침하세요."}</span><button type="button" aria-label="알림 닫기" onClick={() => setSalesNotice(null)}>×</button></div>}
      </div>}

      <div className="adm-seat-layout">
        <section className="adm-seat-stagearea" aria-label="좌석 배치도">
          <div>
            {binding?.ok ? (
              <VenueMap
                layout={binding.layout}
                cells={binding.cells}
                selected={selected}
                filter={filter}
                focusId={detailId}
                onToggle={toggle}
                onFocusSeat={(s) => setFocus(s.id)}
                onRow={(row) => selectMany(matching(filter).filter((s) => s.rowLabel === row))}
              />
            ) : seats.length === 0 ? (
              <EmptyState title="이 회차에 좌석 데이터가 없습니다" />
            ) : (
              <>
                <Callout tone="amber" title="배치도를 표시할 수 없습니다.">
                  {binding && !binding.ok ? BIND_FAILURE_TEXT[binding.reason] : ""} 좌석 위치를 추정하지 않고 열·번호 순서로만 표시합니다.
                </Callout>
                <SeatRowsFallback seats={seats} selected={selected} filter={filter} onToggle={toggle} />
              </>
            )}
            {binding?.ok && binding.missing > 0 && <p className="muted" style={{ fontSize: 12 }}>배치도 위치 {binding.missing}곳은 서버 좌석 데이터가 없어 빈칸(점선)으로 표시했습니다.</p>}
            <SeatLegend views={views} />
          </div>
        </section>

        {/* PC: 처음부터 자리를 차지하는 고정 패널(선택에 따라 배치도 폭이 바뀌지 않음). 모바일: 선택 시에만 하단 시트. */}
        <aside className="adm-seat-panel" aria-label="선택한 좌석" data-open={panelOpen || (filter !== "ALL" && counts[filter] > 0) || undefined}>
          {filter !== "ALL" && counts[filter] > 0 && (
            <div className="adm-seat-tools">
              <button type="button" className="adm-btn adm-btn-sm" onClick={() => selectMany(matching(filter))}>
                {VIEW_LABEL[filter]} 모두 선택
              </button>
            </div>
          )}
          <section className="adm-panel">
            <div className="adm-panel-head">
              <h2>선택한 좌석 {selected.size}석</h2>
              <span className="adm-spacer" />
              {selected.size > 0 && (
                <button type="button" className="adm-btn adm-btn-sm adm-btn-ghost" onClick={clearAll}>
                  선택 해제
                </button>
              )}
              <button type="button" className="adm-sheet-close adm-btn adm-btn-sm adm-btn-ghost" aria-label="패널 닫기" onClick={clearAll}>
                닫기
              </button>
            </div>
            {selected.size===0&&<div className="adm-panel-body muted">배치도에서 좌석을 선택하면 상태와 가능한 작업이 표시됩니다.</div>}
            {selected.size > 0 && (
              <div className="adm-panel-body">
                <SelectedList chosen={chosen} onRemove={(id) => setSelected((p) => new Set([...p].filter((x) => x !== id)))} onFocus={setFocus} />
              </div>
            )}
          </section>
          {moving?.pick && (
            <div className="adm-seat-inline-notice"><span>{moving.fromLabel}에서 옮길 판매 가능 좌석을 선택하세요.</span><button type="button" className="adm-btn adm-btn-sm" onClick={() => setMoving(null)}>취소</button></div>
          )}
          {focused?.fieldKind ? <FieldAllocationInfo key={`${focused.id}:${focused.fieldGroupId}`} seat={focused} sessionId={sessionId} allowed={fieldEnabled}/> : focused && <SeatInfo key={`${focused.id}:${focused.orderId ?? ""}:${seatView(focused)}:${focused.depositReportedAt ?? ""}`} seat={focused} seats={seats} sessionId={sessionId} saleOpen={saleOpen} serverNow={data.data.serverNow} onExpired={data.reload} onMove={ops && can("SEAT_BLOCK") ? (m) => setMoving({ ...m, pick: true }) : undefined} />}
        </aside>
      </div>

      {selected.size > 0 && (
        <div className="adm-selbar" role="region" aria-label="선택 좌석 작업">
          <span>
            <b>{selected.size}석 선택</b> <small>차단 가능 {blockable.length} · 개방 가능 {unblockable.length} · 변경 불가 {chosen.length - blockable.length - unblockable.length}</small>
          </span>
          <span className="adm-spacer" />
          {stale && <small>최신 상태 확인 후 작업할 수 있습니다</small>}
          {can("SEAT_UNBLOCK") && !invitationGroup && (
            <button type="button" className="adm-btn adm-btn-sm adm-btn-light" disabled={unblockable.length === 0 || stale} onClick={() => { batch.reset(); setOp("UNBLOCK"); }}>
              {unblockable.length ? `${unblockable.length}석 판매 개방` : "판매 개방"}
            </button>
          )}
          {can("SEAT_BLOCK") && !invitationGroup && (
            <button type="button" className="adm-btn adm-btn-sm adm-btn-danger" disabled={blockable.length === 0 || stale} onClick={() => { batch.reset(); setOp("BLOCK"); }}>
              {blockable.length ? `${blockable.length}석 차단` : "판매 차단"}
            </button>
          )}
          {fieldEnabled&&invitationEligible&&<button type="button" className="adm-btn adm-btn-sm adm-field-action" disabled={stale||session.salesStatus==="CANCELED"} onClick={()=>setFieldAction("INVITATION")}>초청석 배정</button>}
          {fieldEnabled&&walkInToday&&walkInEligible&&<button type="button" className="adm-btn adm-btn-sm adm-field-action" disabled={stale} onClick={()=>setFieldAction("WALK_IN")}>현장 판매</button>}
          {fieldEnabled&&wholeGroup&&<button type="button" className="adm-btn adm-btn-sm adm-field-action" disabled={stale} onClick={()=>setFieldAction("EDIT")}>정보 수정</button>}
          {fieldEnabled&&invitationGroup&&<button type="button" className="adm-btn adm-btn-sm adm-field-action" disabled={stale} onClick={()=>setFieldAction("RELEASE")}>초청석 해제</button>}
          <button type="button" className="adm-btn adm-btn-sm" onClick={clearAll}>
            취소
          </button>
        </div>
      )}

      {fieldAction&&<FieldAllocationDialog key={fieldAction} action={fieldAction} sessionId={sessionId} startsAt={session.startsAt} seats={chosen} disabled={stale||(fieldAction==="WALK_IN"&&(!walkInToday||!walkInEligible))||(fieldAction==="INVITATION"&&!invitationEligible)||(fieldAction==="EDIT"&&!wholeGroup)||(fieldAction==="RELEASE"&&!invitationGroup)} onClose={()=>setFieldAction(null)} onDone={()=>{setFieldAction(null);clearAll();data.reload();onChanged();toast("좌석 작업을 완료했습니다.");}}/>}
      {op && (
        <ConfirmDialog
          title={op === "BLOCK" ? `${targets.length}석 판매 차단` : `${targets.length}석 판매 개방`}
          description={
            op === "BLOCK"
              ? "차단한 좌석은 고객 화면에서 선택할 수 없게 됩니다. 이미 판매·결제 중인 좌석은 서버가 거부합니다."
              : "개방한 좌석은 즉시 고객이 예매할 수 있습니다. 예비 사석 개방은 승인된 기준(회차·좌석·시야 확인)에 따른 것인지 확인하세요."
          }
          confirmLabel={op === "BLOCK" ? "차단" : "판매 개방"}
          tone={op === "BLOCK" ? "danger" : "primary"}
          confirmPhrase={op === "UNBLOCK" ? "판매 개방" : undefined}
          busy={batch.busy}
          error={batch.error}
          confirmDisabled={stale || targets.length === 0 || reason.trim().length < 2 || reason.trim().length > 200}
          onClose={() => {
            setOp(null);
            setReason("");
          }}
          onConfirm={async () => {
            const r = await batch.run(op, targets, reason.trim());
            if (!r.ok) return;
            setOp(null);
            setReason("");
            setResults({ op, list: r.value, at: clock() });
            setSelected(new Set());
            setFocus(null);
            data.reload();
            onChanged();
          }}
        >
          <p style={{ margin: "0 0 6px", fontSize: 13 }}>
            <b>{formatSessionTime(session.startsAt)}</b> 회차
          </p>
          <p style={{ margin: 0, fontSize: 13, lineHeight: 1.7 }}>{targets.map(seatName).join(", ")}</p>
          {reserveTargets > 0 && (
            <p className="muted" style={{ fontSize: 13 }}>예비 사석 {reserveTargets}석 포함 · 실제 판매 가능한 좌석인지 확인하세요.</p>
          )}
          {chosen.length > targets.length && <p className="muted" style={{ fontSize: 12.5 }}>변경할 수 없는 {chosen.length - targets.length}석은 제외됩니다.</p>}
          <ReasonField value={reason} onChange={setReason} label={`${op === "BLOCK" ? "차단" : "개방"} 사유(필수)`} hint="2~200자. 개인정보를 포함하지 마세요. 작업 기록에 남습니다." />
        </ConfirmDialog>
      )}
      {moving && !moving.pick && moving.target !== undefined && (
        <MoveSeatDialog
          sessionId={sessionId}
          orderItemId={moving.orderItemId}
          fromLabel={moving.fromLabel}
          price={moving.price}
          initialTarget={moving.target}
          onClose={() => setMoving(null)}
          onDone={(msg) => {
            setMoving(null);
            toast(msg);
            data.reload();
            onChanged();
          }}
        />
      )}
    </>
  );
}

function SelectedList({ chosen, onRemove, onFocus }: { chosen: AdminSeat[]; onRemove: (id: string) => void; onFocus: (id: string) => void }) {
  const groups = new Map<SeatView, AdminSeat[]>();
  for (const s of chosen) groups.set(seatView(s), [...(groups.get(seatView(s)) ?? []), s]);
  return (
    <div className="adm-stack" style={{ gap: 10 }}>
      {[...groups.entries()].map(([v, list]) => (
        <div key={v}>
          <div className="adm-row" style={{ marginBottom: 6 }}>
            <span className="adm-swatch adm-vseat" data-view={v} aria-hidden="true" />
            <b style={{ fontSize: 12.5 }}>
              {VIEW_LABEL[v]} {list.length}석
            </b>
          </div>
          <div className="adm-chips">
            {list.map((s) => (
              <span key={s.id} className="adm-chip" style={{ display: "inline-flex", alignItems: "center", gap: 4, paddingRight: 4, cursor: "default" }}>
                <button type="button" style={{ all: "unset", cursor: "pointer" }} onClick={() => onFocus(s.id)}>
                  {seatName(s)}
                </button>
                <button type="button" aria-label={`${seatName(s)} 선택 해제`} style={{ all: "unset", cursor: "pointer", padding: "0 4px", color: "var(--adm-text-3)" }} onClick={() => onRemove(s.id)}>
                  ×
                </button>
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function SeatOwner({ seat, sessionId, onMove }: { seat: AdminSeat; sessionId: string; onMove?: (m: { orderItemId: string; fromLabel: string; price: string }) => void }) {
  const ops = useOps()!;
  const r = useAsync(() => ops.seatOwner(seat.id), [seat.id]);
  if (r.status === "error" && !r.data) return <p className="muted" style={{ fontSize: 12.5 }}>예매 정보를 불러오지 못했습니다.</p>;
  if (r.data === null && r.status === "loading") return <p className="muted" style={{ fontSize: 12.5 }}>예매 정보를 불러오는 중…</p>;
  if (r.data === null)
    return (
      <p className="adm-owner muted" style={{ fontSize: 12.5 }}>
        결제 완료 예매가 연결돼 있지 않습니다(별도 검토 중인 예매일 수 있음). <Link className="adm-link" href={`/admin/orders?state=NEEDS_REVIEW`}>별도 검토 필요 예매 보기</Link>
      </p>
    );
  const o = r.data;
  return (
    <div className="adm-owner">
      <div>
        <b>{o.name}</b> · <span className="mono">{o.orderNumber}</span>
      </div>
      <div className="adm-row" style={{ gap: 6, marginTop: 8, flexWrap: "wrap" }}>
        <Link className="adm-btn adm-btn-sm" href={`/admin/orders/${o.orderId}?from=${encodeURIComponent(`/admin/seats?session=${sessionId}`)}`}>
          예매 상세
        </Link>
        {onMove && (
          <button type="button" className="adm-btn adm-btn-sm adm-btn-primary" disabled={!o.movable} onClick={() => onMove({ orderItemId: o.orderItemId, fromLabel: o.seatLabel, price: seat.price })}>
            좌석 변경
          </button>
        )}
      </div>
      {!o.movable && o.reason && <p className="adm-hint">{o.reason}</p>}
    </div>
  );
}

function SeatInfo({ seat, seats, sessionId, saleOpen, serverNow, onExpired, onMove }: { seat: AdminSeat; seats: readonly AdminSeat[]; sessionId: string; saleOpen: boolean; serverNow?: string; onExpired:()=>void; onMove?: (m: { orderItemId: string; fromLabel: string; price: string }) => void }) {
  const ops = useOps();
  const v = seatView(seat);
  const check = canChangeSeat(seat, seat.status === "BLOCKED" ? "UNBLOCK" : "BLOCK");
  const linked = !ops && !!seat.orderId && (v === "SOLD" || v === "HELD");

  return (
    <section className="adm-panel">
      <div className="adm-panel-head">
        <h2>{seatName(seat)}</h2>
        <span className="adm-spacer" />
        <span className="adm-row" style={{ gap: 6, fontSize: 12.5 }}>
          <span className="adm-swatch adm-vseat" data-view={v} aria-hidden="true" />
          {VIEW_LABEL[v]}
        </span>
      </div>
      <div className="adm-panel-body">
        <dl className="adm-dl">
          {!linked && v !== "BLOCKED" && v !== "RESERVE" && <><dt>가격</dt><dd>{formatWon(seat.price)}</dd></>}
          {(v === "BLOCKED" || v === "RESERVE") && <><dt>차단 사유</dt><dd>{seat.blockReason ?? (v === "RESERVE" ? "예비 사석" : "기록된 사유 없음")}</dd>{seat.blockedAt && <><dt>차단 일시</dt><dd>{formatDateTime(seat.blockedAt, true)}</dd></>}{seat.blockedBy && <><dt>처리 관리자</dt><dd>{seat.blockedBy}</dd></>}{(!check.ok || !saleOpen) && <><dt>개방 제한</dt><dd>{!check.ok ? check.reason : "현재 회차의 신규 판매가 중지 또는 마감되었습니다."}</dd></>}</>}
          {!linked && v === "HELD" && <><dt>점유</dt><dd>{seat.holdStatus ? seat.paymentMode==="MANUAL_TRANSFER"&&seat.depositReportedAt?"입금 확인 대기":`${seat.holdStatus === "CONFIRMING" ? "결제 확인 중" : "예매 진행 중"}${seat.holdExpiresAt&&seat.holdStatus==="ACTIVE" ? ` · ${formatDateTime(seat.holdExpiresAt, true)} 만료` : ""}` : "없음"}</dd></>}
          {!linked&&seat.holdStatus==="ACTIVE"&&v==="HELD"&&seat.holdExpiresAt&&serverNow&&<><dt>남은 점유 시간</dt><dd><HoldCountdown key={`${seat.id}:${seat.holdExpiresAt}`} expiresAt={seat.holdExpiresAt} serverNow={serverNow} onExpired={onExpired}/></dd></>}
        </dl>
        {linked && <SeatBookingInfo seat={seat} seats={seats} sessionId={sessionId} onExpired={onExpired} />}
        {ops && seat.status === "SOLD" && <SeatOwner key={seat.id} seat={seat} sessionId={sessionId} onMove={onMove} />}
        {!linked && ((!ops && seat.status === "SOLD") || v === "HELD") && (
          <p style={{ margin: "10px 0 0", fontSize: 12.5 }}>
            <Link className="adm-link" href={seat.orderId?`/admin/orders/${seat.orderId}?from=${encodeURIComponent(`/admin/seats?session=${sessionId}`)}`:`/admin/orders?sessionId=${sessionId}`}>
              {seat.orderId?"해당 예매 상세":"이 회차의 예매 보기"}
            </Link>
          </p>
        )}
      </div>
    </section>
  );
}

/** Read-only detail for the focused seat. Uses the existing authorized order endpoint, never preloads the hall's contacts. */
function SeatBookingInfo({ seat, seats, sessionId, onExpired }: { seat: AdminSeat; seats: readonly AdminSeat[]; sessionId: string; onExpired: () => void }) {
  const api = useAdminApi();
  const r = useAsync(() => api.order(seat.orderId!), [seat.orderId]);
  useEffect(() => {
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") r.reload(); }, 15000);
    return () => window.clearInterval(timer);
  }, [r.reload]);
  const href = `/admin/orders/${seat.orderId}?from=${encodeURIComponent(`/admin/seats?session=${sessionId}&order=${seat.orderId}`)}`;
  const summary = r.data ? seatBookingSummary(r.data, seat, seats, sessionId) : null;
  const detailLink = <Link className="adm-seat-booking-link" href={href}>해당 예매 상세 <span aria-hidden="true">→</span></Link>;
  if (r.status === "error") return <div className="adm-seat-booking"><p className="muted" role="alert">예매 정보를 불러오지 못했습니다.</p><button type="button" className="adm-btn adm-btn-sm" onClick={r.reload}>다시 시도</button>{detailLink}</div>;
  if (!r.data) return <div className="adm-seat-booking"><p className="muted" aria-busy="true">예매 정보를 불러오는 중…</p>{detailLink}</div>;
  if (!summary) return <div className="adm-seat-booking"><p className="muted">좌석과 예매의 현재 상태가 일치하지 않습니다.</p><button type="button" className="adm-btn adm-btn-sm" onClick={() => { r.reload(); onExpired(); }}>다시 확인</button>{detailLink}</div>;
  const o = r.data;
  const held = seatView(seat) === "HELD";
  const isTransfer = o.paymentMode === "MANUAL_TRANSFER";
  const reported = isTransfer && !!(seat.depositReportedAt || o.depositReportedAt);
  const orderStatus = ORDER_STATUS[o.status]?.label ?? o.status;
  const now = o.serverNow;
  const due = o.depositDueAt;
  const inDeposit = isTransfer && !!due && !!now && Date.parse(due) > Date.parse(now);
  const deadline = inDeposit ? due : o.holdExpiresAt;
  const timerLabel = inDeposit ? "남은 입금 시간" : isTransfer ? "남은 좌석 보호 시간" : "남은 점유 시간";
  const timerState = inDeposit ? "입금 대기" : isTransfer ? "입금 완료 알림 가능 시간" : "예매 진행 중";
  return <div className="adm-seat-booking">
    {held && <div className="adm-seat-booking-phase">
      {reported ? <><span className="muted">입금 확인</span><strong>입금 확인 대기</strong></> : seat.holdStatus === "ACTIVE" && deadline && now ? <><span className="muted">{timerLabel}</span><SeatPhaseCountdown key={deadline} expiresAt={deadline} serverNow={now} onExpired={() => { r.reload(); onExpired(); }} /><span className="muted">{timerState}</span></> : <strong>{orderStatus}</strong>}
    </div>}
    <div className="adm-seat-booking-person"><span className="muted">예매자</span><strong>{o.customerName ?? "—"}</strong><span>{o.customerPhone ?? "—"}</span></div>
    <dl className="adm-dl adm-seat-booking-fields">
      <dt>예매번호</dt><dd className="mono">{o.orderNumber}</dd>
      <dt>예매 좌석</dt><dd>{summary.labels.join(", ")} · 총 {summary.labels.length}매</dd>
      <dt>예매 일시</dt><dd>{formatDateTime(o.createdAt)}</dd>
      {held ? <><dt>총 예매 금액</dt><dd>{formatWon(o.totalAmount)}</dd></> : <><dt>결제 완료</dt><dd>{formatDateTime(o.paidAt)}</dd><dt>좌석 가격</dt><dd>{formatWon(seat.price)}</dd><dt>티켓 상태</dt><dd>{summary.ticketStatus === "ISSUED" ? "발권 완료" : summary.ticketStatus === "USED" ? "사용 완료" : summary.ticketStatus ? (TICKET_STATUS[summary.ticketStatus]?.label ?? summary.ticketStatus) : "확인 필요"}</dd></>}
    </dl>
    {detailLink}
  </div>;
}

function SeatPhaseCountdown({expiresAt,serverNow,onExpired}:{expiresAt:string;serverNow:string;onExpired:()=>void}) {
  const remaining = useServerCountdown(expiresAt,serverNow);
  const notified = useRef(false);
  useEffect(() => {
    if (remaining === 0 && !notified.current) { notified.current = true; onExpired(); }
  }, [remaining,onExpired]);
  return <strong className="adm-seat-booking-timer mono">{remaining === null ? "—" : formatMmSs(remaining)}</strong>;
}

function ResultSummary({ results, byId, verified, reloading, onClose }: { results: { op: SeatOp; list: SeatOpResult[]; at: number }; byId: Map<string, AdminSeat>; verified: boolean; reloading: boolean; onClose: () => void }) {
  const s = summarizeResults(results.list);
  const problems = results.list.filter(r => !r.ok);
  const action = results.op === "BLOCK" ? "판매 차단" : "판매 개방";
  const name = (id: string) => byId.get(id) ? seatName(byId.get(id)!) : "좌석";
  return <div className="adm-seat-notice" role="status">
    <div><strong>{verified ? (s.changed ? `${s.changed}석 ${action} 완료` : `이미 ${action}된 좌석 ${s.unchanged}석`) : problems.length ? `${action}: 변경 ${s.changed}석 · 실패 ${s.failed}석 · 미처리 ${s.skipped}석` : `${action} 결과 확인 중`}</strong>
    {!verified && <p>{reloading ? "서버 상태를 확인하는 중입니다." : "최신 좌석 상태를 확인하지 못했거나 일부 작업이 실패했습니다."}</p>}
    {problems.length > 0 && <ul>{problems.map(f => <li key={f.seatId}>{name(f.seatId)}: {f.message}</li>)}</ul>}</div>
    <button type="button" aria-label="알림 닫기" onClick={onClose}>×</button>
  </div>;
}

const SHORT_LABEL: Record<SeatView, string> = { AVAILABLE: "가능", HELD: "점유", SOLD: "판매", RESERVE: "사석", BLOCKED: "차단", INVITATION: "초청석" };

const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
const kst = (iso: string) => new Date(new Date(iso).getTime() + 9 * 3_600_000);

/** 회차 선택: 날짜별로 두 회차씩 묶은 간결한 선택(2차 검수). role=radiogroup — 방향키는 브라우저 기본 Tab 이동. */
function SessionPicker({ sessions, loading, value, onChange }: { sessions: { id: string; startsAt: string; status: string; seats: { available: number } }[]; loading: boolean; value: string | null; onChange: (id: string) => void }) {
  if (loading) return <p className="muted" style={{ fontSize: 13 }}>회차를 불러오는 중…</p>;
  const days = new Map<string, typeof sessions>();
  for (const s of sessions) {
    const d = kst(s.startsAt);
    const key = `${d.getUTCMonth() + 1}.${d.getUTCDate()} (${WEEK[d.getUTCDay()]})`;
    days.set(key, [...(days.get(key) ?? []), s]);
  }
  return (
    <div className="adm-sesspick" role="radiogroup" aria-label="회차 선택">
      {[...days].map(([day, list]) => (
        <div key={day} className="adm-sesspick-day">
          <span className="adm-sesspick-date">{day}</span>
          <div className="adm-sesspick-times">
            {list.map((s) => {
              const d = kst(s.startsAt);
              const time = `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
              return (
                <button key={s.id} type="button" role="radio" aria-checked={s.id === value} onClick={() => onChange(s.id)} title={`잔여 ${s.seats.available}석`}>
                  <span className="adm-seat-session-time">{time}</span><span className="adm-seat-session-status">{s.status === "PAUSED" ? "중지" : s.status === "ON_SALE" ? "판매 중" : (SALES_STATUS[s.status]?.label ?? s.status)}</span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
