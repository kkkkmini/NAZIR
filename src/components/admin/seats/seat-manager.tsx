"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { adminApi } from "../api/endpoints";
import type { AdminSeat } from "../api/types";
import { describeError } from "../model/errors";
import { formatDateTime, formatSessionTime, formatWon, UUID_RE } from "../model/format";
import { SALES_STATUS, SEAT_STATUS, labelOf } from "../model/labels";
import { canChangeSeat, SEAT_BATCH_MAX, seatCounts, seatGrid, seatName, summarizeResults, type SeatOp, type SeatOpResult } from "../model/seats";
import { useAdminSession } from "../shell/session";
import { useAsync, useMutation } from "../ui/hooks";
import { Callout, ConfirmDialog, EmptyState, ErrorState, LoadingBlock, PageHeader, StatusBadge, useToast } from "../ui/primitives";
import { useQueryState } from "../ui/query-state";
import { SessionPicker } from "./session-picker";

const LEGEND: { status: AdminSeat["displayStatus"]; label: string }[] = [
  { status: "AVAILABLE", label: "판매 가능" },
  { status: "HELD", label: "임시 점유" },
  { status: "SOLD", label: "판매 완료" },
  { status: "BLOCKED", label: "차단" },
];

export function SeatManager() {
  const q = useQueryState();
  const raw = q.get("session");
  const sessionId = UUID_RE.test(raw) ? raw.toLowerCase() : null;
  return (
    <>
      <PageHeader title="좌석 관리" description="회차별 실제 좌석 상태를 확인하고, 판매 가능 좌석을 차단하거나 차단을 해제합니다." />
      <SessionPicker value={sessionId} onChange={(id) => q.set({ session: id })} />
      {sessionId ? <SessionSeats key={sessionId} sessionId={sessionId} /> : <EmptyState title="회차를 선택하세요">공연과 회차를 고르면 좌석 배치와 상태가 표시됩니다.</EmptyState>}
    </>
  );
}

function SessionSeats({ sessionId }: { sessionId: string }) {
  const { can } = useAdminSession();
  const toast = useToast();
  const data = useAsync(() => adminApi().sessionSeats(sessionId), [sessionId]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [focus, setFocus] = useState<string | null>(null);
  const [op, setOp] = useState<SeatOp | null>(null);
  const [results, setResults] = useState<SeatOpResult[] | null>(null);
  const [filter, setFilter] = useState<AdminSeat["displayStatus"] | "ALL">("ALL");

  const seats = useMemo(() => data.data?.seats ?? [], [data.data]);
  const grid = useMemo(() => seatGrid(seats), [seats]);
  const counts = useMemo(() => seatCounts(seats), [seats]);
  const byId = useMemo(() => new Map(seats.map((s) => [s.id, s])), [seats]);
  const chosen = [...selected].map((id) => byId.get(id)).filter((s): s is AdminSeat => !!s);
  const blockable = chosen.filter((s) => canChangeSeat(s, "BLOCK").ok);
  const unblockable = chosen.filter((s) => canChangeSeat(s, "UNBLOCK").ok);
  const focused = focus ? byId.get(focus) ?? null : null;

  /** 서버는 좌석 1개씩 처리한다 — 순차 실행하고 좌석별 결과를 남긴 뒤 전체를 다시 조회한다. */
  const batch = useMutation(async (kind: SeatOp, targets: AdminSeat[]) => {
    const out: SeatOpResult[] = [];
    for (const seat of targets) {
      try {
        const r = kind === "BLOCK" ? await adminApi().blockSeat(seat.id) : await adminApi().unblockSeat(seat.id);
        out.push({ seatId: seat.id, ok: true, changed: r.changed });
      } catch (e) {
        out.push({ seatId: seat.id, ok: false, message: describeError(e) });
        // 세션 만료·권한 거부면 나머지를 시도하지 않는다.
        const code = (e as { code?: string }).code;
        if (code === "ADMIN_AUTH_REQUIRED" || code === "ADMIN_PERMISSION_DENIED" || code === "ADMIN_AUTH_UNAVAILABLE") break;
      }
    }
    return out;
  });

  if (data.status === "error" && !data.data) return <ErrorState error={data.error} onRetry={data.reload} title="좌석을 불러오지 못했습니다" />;
  if (!data.data) return <LoadingBlock label="좌석을 불러오는 중…" />;
  const { session } = data.data;
  const targets = op === "BLOCK" ? blockable : unblockable;

  function toggle(seat: AdminSeat) {
    setFocus(seat.id);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(seat.id)) next.delete(seat.id);
      else if (next.size < SEAT_BATCH_MAX) next.add(seat.id);
      return next;
    });
  }

  return (
    <>
      <div className="adm-stat-grid">
        <div className="adm-stat">
          <div className="adm-stat-label">회차</div>
          <div style={{ marginTop: 6, fontWeight: 700 }}>{formatSessionTime(session.startsAt)}</div>
          <div className="adm-stat-note">
            운영 판매 상태 <StatusBadge map={SALES_STATUS} value={session.salesStatus} />
          </div>
        </div>
        {LEGEND.map((l) => (
          <button key={l.status} type="button" className="adm-stat" style={{ textAlign: "left", cursor: "pointer", font: "inherit", outline: filter === l.status ? "2px solid var(--adm-focus)" : undefined }} onClick={() => setFilter((f) => (f === l.status ? "ALL" : l.status))} aria-pressed={filter === l.status}>
            <div className="adm-stat-label">{l.label}</div>
            <div className="adm-stat-value">{counts[l.status].toLocaleString("ko-KR")}</div>
            <div className="adm-stat-note">전체 {counts.total}석 중 · 눌러서 강조</div>
          </button>
        ))}
      </div>

      {session.salesStatus !== "ON_SALE" && (
        <Callout tone="amber">이 회차의 운영 판매 상태는 &lsquo;{labelOf(SALES_STATUS, session.salesStatus).label}&rsquo;입니다. 판매 상태 변경은 아직 관리자 API가 없어 콘솔에서 할 수 없습니다.</Callout>
      )}

      {results && (
        <ResultSummary
          results={results}
          byId={byId}
          onClose={() => setResults(null)}
        />
      )}

      <div className="adm-grid-2">
        <section className="adm-panel">
          <div className="adm-panel-head">
            <h2>좌석 배치</h2>
            <span className="adm-spacer" />
            <button type="button" className="adm-btn adm-btn-sm" onClick={data.reload} disabled={data.status === "loading"}>
              {data.status === "loading" ? "조회 중…" : "다시 조회"}
            </button>
          </div>
          <div className="adm-panel-body">
            <div className="adm-seat-legend" style={{ marginBottom: 14 }}>
              {LEGEND.map((l) => (
                <span key={l.status}>
                  <span className="adm-seat adm-seat-swatch" data-status={l.status} />
                  {l.label}
                </span>
              ))}
              <span className="muted">· 좌석을 눌러 선택(최대 {SEAT_BATCH_MAX}석)</span>
            </div>
            {seats.length === 0 ? (
              <EmptyState title="이 회차에 좌석 데이터가 없습니다" />
            ) : (
              <div className="adm-seat-scroll">
                {grid.map((sec) => (
                  <div className="adm-seat-section" key={sec.name}>
                    <h3>{sec.name}</h3>
                    {sec.rows.map((row) => (
                      <div className="adm-seat-row" key={row.label}>
                        <span className="adm-seat-row-label">{row.label}</span>
                        {row.seats.map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            className="adm-seat"
                            data-status={s.displayStatus}
                            aria-pressed={selected.has(s.id)}
                            aria-label={`${seatName(s)} ${labelOf(SEAT_STATUS, s.displayStatus).label}`}
                            title={`${seatName(s)} · ${labelOf(SEAT_STATUS, s.displayStatus).label} · ${s.svgSeatId}`}
                            style={filter !== "ALL" && s.displayStatus !== filter ? { opacity: 0.25 } : undefined}
                            onClick={() => toggle(s)}
                          >
                            {s.seatNumber}
                          </button>
                        ))}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
            <p className="muted" style={{ fontSize: 12, margin: "8px 0 0" }}>
              공연장 배치도 SVG가 확정되지 않아(E-003) 실제 좌석 데이터의 구역·열·번호 순서로 표시합니다. 좌석 위치를 임의로 만들지 않습니다.
            </p>
          </div>
        </section>

        <aside>
          <section className="adm-panel">
            <div className="adm-panel-head">
              <h2>선택 {selected.size}석</h2>
              <span className="adm-spacer" />
              {selected.size > 0 && (
                <button type="button" className="adm-btn adm-btn-sm adm-btn-ghost" onClick={() => setSelected(new Set())}>
                  선택 해제
                </button>
              )}
            </div>
            <div className="adm-panel-body">
              {selected.size === 0 ? (
                <span className="muted">좌석을 선택하면 차단·해제할 수 있습니다.</span>
              ) : (
                <>
                  <p style={{ margin: "0 0 10px", fontSize: 13 }}>
                    차단 가능 {blockable.length}석 · 해제 가능 {unblockable.length}석 · 변경 불가 {chosen.length - blockable.length - unblockable.length}석
                  </p>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {can("SEAT_BLOCK") && (
                      <button type="button" className="adm-btn adm-btn-sm adm-btn-danger" disabled={blockable.length === 0} onClick={() => setOp("BLOCK")}>
                        {blockable.length}석 차단
                      </button>
                    )}
                    {can("SEAT_UNBLOCK") && (
                      <button type="button" className="adm-btn adm-btn-sm" disabled={unblockable.length === 0} onClick={() => setOp("UNBLOCK")}>
                        {unblockable.length}석 차단 해제
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          </section>
          {focused && <SeatInfo seat={focused} sessionId={sessionId} />}
        </aside>
      </div>

      {op && (
        <ConfirmDialog
          title={op === "BLOCK" ? `좌석 ${targets.length}석 차단` : `좌석 ${targets.length}석 차단 해제`}
          description={
            op === "BLOCK"
              ? "차단한 좌석은 고객에게 '판매 불가'로 표시되어 예매할 수 없습니다. 판매·점유 중 좌석은 서버가 거부합니다."
              : "해제한 좌석은 즉시 판매 가능 상태가 되어 고객이 예매할 수 있습니다. 승인된 개방 대상인지 확인하세요."
          }
          confirmLabel={op === "BLOCK" ? "차단" : "해제"}
          tone={op === "BLOCK" ? "danger" : "primary"}
          busy={batch.busy}
          onClose={() => setOp(null)}
          onConfirm={async () => {
            const r = await batch.run(op, targets);
            if (!r.ok) return;
            setOp(null);
            setResults(r.value);
            setSelected(new Set());
            const s = summarizeResults(r.value);
            toast(`변경 ${s.changed}석 · 이미 반영 ${s.unchanged}석 · 실패 ${s.failed}석`, s.failed ? "red" : undefined);
            data.reload();
          }}
        >
          <p style={{ margin: 0, fontSize: 13 }}>{targets.map(seatName).join(", ")}</p>
          {chosen.length > targets.length && <p className="muted" style={{ fontSize: 12.5 }}>변경할 수 없는 {chosen.length - targets.length}석은 제외됩니다.</p>}
        </ConfirmDialog>
      )}
    </>
  );
}

function SeatInfo({ seat, sessionId }: { seat: AdminSeat; sessionId: string }) {
  const check = canChangeSeat(seat, seat.status === "BLOCKED" ? "UNBLOCK" : "BLOCK");
  const guide = check.ok ? `${seat.status === "BLOCKED" ? "차단 해제" : "차단"} 가능${check.note ? ` — ${check.note}` : ""}` : check.reason;
  return (
    <section className="adm-panel">
      <div className="adm-panel-head">
        <h2>{seatName(seat)}</h2>
        <span className="adm-spacer" />
        <StatusBadge map={SEAT_STATUS} value={seat.displayStatus} />
      </div>
      <div className="adm-panel-body">
        <dl className="adm-dl">
          <dt>좌석 키</dt>
          <dd className="mono">{seat.svgSeatId}</dd>
          <dt>가격</dt>
          <dd>{formatWon(seat.price)}</dd>
          <dt>물리 상태</dt>
          <dd>{labelOf(SEAT_STATUS, seat.status).label}</dd>
          <dt>점유</dt>
          <dd>{seat.holdStatus ? `${seat.holdStatus}${seat.holdExpiresAt ? ` · 만료 ${formatDateTime(seat.holdExpiresAt, true)}` : ""}` : "없음"}</dd>
          <dt>좌석 ID</dt>
          <dd className="mono">{seat.id}</dd>
        </dl>
        <p style={{ margin: "12px 0 0", fontSize: 12.5 }} className={check.ok ? "muted" : undefined}>
          {guide}
        </p>
        {(seat.status === "SOLD" || seat.displayStatus === "HELD") && (
          <p style={{ margin: "8px 0 0", fontSize: 12.5 }}>
            <Link className="adm-link" href={`/admin/orders?sessionId=${sessionId}`}>
              이 회차의 주문 보기
            </Link>
          </p>
        )}
      </div>
    </section>
  );
}

function ResultSummary({ results, byId, onClose }: { results: SeatOpResult[]; byId: Map<string, AdminSeat>; onClose: () => void }) {
  const s = summarizeResults(results);
  const failed = results.filter((r) => !r.ok);
  return (
    <div className="adm-callout" data-tone={s.failed ? "amber" : "green"}>
      <div style={{ flex: 1 }}>
        <strong>작업 결과</strong> 변경 {s.changed}석 · 이미 반영 {s.unchanged}석 · 실패 {s.failed}석 (다시 조회한 서버 상태가 아래 배치에 반영되었습니다)
        {failed.length > 0 && (
          <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
            {failed.map((f) => (
              <li key={f.seatId}>
                {byId.get(f.seatId) ? seatName(byId.get(f.seatId)!) : f.seatId}: {f.message}
              </li>
            ))}
          </ul>
        )}
      </div>
      <button type="button" className="adm-btn adm-btn-sm adm-btn-ghost" onClick={onClose}>
        닫기
      </button>
    </div>
  );
}
