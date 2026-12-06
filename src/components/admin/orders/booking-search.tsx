"use client";

import { Select } from "../ui/select";
import { useEffect, useState, type FormEvent } from "react";
import { listKey, withFrom } from "../model/back";
import { useOps } from "../api/context";
import type { BookingFlag, BookingStateKey } from "../api/ops";
import { BOOKING_STATE_LABEL, BOOKING_STATE_TONE } from "../model/booking";
import { formatDateTime, formatWon, UUID_RE } from "../model/format";
import { useAsync } from "../ui/hooks";
import Link, { useAdminRouter } from "../ui/link";
import { EmptyState, ErrorState, LoadingRows, PageHeader, Pagination } from "../ui/primitives";
import { oneOf, parseOffset, useQueryState } from "../ui/query-state";
import { useSessionDirectory } from "../ui/sessions";

const STATES = Object.keys(BOOKING_STATE_LABEL) as BookingStateKey[];
const FLAGS: BookingFlag[] = ["EXCESS_PAYMENT", "REFUND_FAILED", "SEAT_CHANGED", "PAYMENT_UNKNOWN_PROLONGED"];
export const FLAG_LABEL: Record<BookingFlag, string> = { EXCESS_PAYMENT: "중복 결제", REFUND_FAILED: "환불 실패", SEAT_CHANGED: "좌석 변경됨", PAYMENT_UNKNOWN_PROLONGED: "결과 미확정 30분 이상" };
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const LIMIT = 30;

export function BookingStateBadge({ state }: { state: BookingStateKey }) {
  return (
    <span className="adm-badge" data-tone={BOOKING_STATE_TONE[state]}>
      {BOOKING_STATE_LABEL[state]}
    </span>
  );
}

/**
 * 예매 관리(목표 화면 — 데모). 하나의 검색창에서 예매번호·이름·전화번호를 찾는다.
 * 검색은 서버(데모 저장소) 전체를 대상으로 하며, 화면에 불러온 일부만 거르는 방식이 아니다.
 */
/**
 * 검색어(이름·전화번호가 될 수 있음)는 URL·브라우저 기록·저장소에 남기지 않는다(A-2 감사 · GPT 지적).
 * 탭 메모리에만 두어 상세 → 목록 복귀 시 같은 결과를 다시 보여 준다. 새로고침하면 사라진다.
 */
let searchMemory = "";

export function BookingSearch() {
  const ops = useOps()!;
  const router = useAdminRouter();
  const q = useQueryState();
  const dir = useSessionDirectory();
  const legacyQ = q.get("q");
  const [text, setText] = useState(() => (legacyQ ? legacyQ.slice(0, 60) : searchMemory));
  const state = oneOf(q.get("state"), STATES);
  const flag = oneOf(q.get("flag"), FLAGS);
  const sessionId = UUID_RE.test(q.get("sessionId")) ? q.get("sessionId") : null;
  const from = DATE_RE.test(q.get("from")) ? q.get("from") : null;
  const to = DATE_RE.test(q.get("to")) ? q.get("to") : null;
  const offset = parseOffset(q.get("offset"));
  const [draft, setDraft] = useState(text);
  // 예전 링크·북마크의 ?q= 는 한 번 읽어 메모리로 옮기고 주소에서 지운다.
  useEffect(() => {
    if (!legacyQ) return;
    searchMemory = legacyQ.slice(0, 60);
    q.set({ q: null });
  }, [legacyQ, q]);

  const list = useAsync(() => ops.searchBookings({ q: text, state, flag, sessionId, from, to, offset, limit: LIMIT }), [text, state, flag, sessionId, from, to, offset]);
  const sessionLabel = (id: string) => {
    const s = dir.byId.get(id);
    return s ? `${s.index}회 · ${s.short}` : "—";
  };
  const filtered = !!(text || state || flag || sessionId || from || to);

  // R32: 상세에서 돌아오면 같은 조건의 목록 스크롤 위치를 한 번 복원한다(저장값은 숫자뿐, 키는 쿼리 해시).
  const loaded = !!list.data;
  useEffect(() => {
    if (!loaded) return;
    try {
      const k = listKey(window.location.search);
      const y = Number(sessionStorage.getItem(k));
      sessionStorage.removeItem(k);
      if (y > 0) window.scrollTo(0, y);
    } catch {
      /* 저장소 사용 불가 — 복원 생략 */
    }
  }, [loaded]);
  function open(id: string) {
    try {
      sessionStorage.setItem(listKey(window.location.search), String(Math.round(window.scrollY)));
    } catch {
      /* 무시 */
    }
    return withFrom(`/admin/orders/${id}`, `/admin/orders${window.location.search}`);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const v = draft.trim().slice(0, 60);
    searchMemory = v;
    setText(v);
    if (offset) q.set({ offset: null });
  }

  return (
    <>
      <PageHeader title="예매 관리" description="예매번호·이름·전화번호로 찾고, 결제·환불·좌석 변경을 한 화면에서 처리합니다." />
      <form className="adm-searchbar" onSubmit={submit} role="search">
        <input
          className="adm-input adm-search-input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="예매번호, 이름, 전화번호(뒤 4자리 이상)"
          aria-label="예매 검색"
          maxLength={60}
          type="search"
        />
        <button className="adm-btn adm-btn-primary" type="submit">
          검색
        </button>
      </form>
      <div className="adm-filters">
        <label className="adm-filter">
          <span>상태</span>
          <Select className="adm-select" value={state ?? ""} onChange={(e) => q.set({ state: e.target.value || null })}>
            <option value="">전체</option>
            {STATES.map((s) => (
              <option key={s} value={s}>
                {BOOKING_STATE_LABEL[s]}
              </option>
            ))}
          </Select>
        </label>
        <label className="adm-filter">
          <span>회차</span>
          <Select className="adm-select" value={sessionId ?? ""} onChange={(e) => q.set({ sessionId: e.target.value || null })}>
            <option value="">전체 회차</option>
            {dir.sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.index}회 · {s.short}
              </option>
            ))}
          </Select>
        </label>
        <label className="adm-filter">
          <span>예매일 시작</span>
          <input className="adm-input" type="date" value={from ?? ""} onChange={(e) => q.set({ from: e.target.value || null })} />
        </label>
        <label className="adm-filter">
          <span>예매일 끝</span>
          <input className="adm-input" type="date" value={to ?? ""} onChange={(e) => q.set({ to: e.target.value || null })} />
        </label>
        <label className="adm-filter">
          <span>예외</span>
          <Select className="adm-select" value={flag ?? ""} onChange={(e) => q.set({ flag: e.target.value || null })}>
            <option value="">전체</option>
            {FLAGS.map((f) => (
              <option key={f} value={f}>
                {FLAG_LABEL[f]}
              </option>
            ))}
          </Select>
        </label>
        {filtered && (
          <button
            className="adm-btn adm-btn-ghost"
            type="button"
            onClick={() => {
              setDraft("");
              setText("");
              searchMemory = "";
              q.set({ q: null, state: null, flag: null, sessionId: null, from: null, to: null });
            }}
          >
            조건 초기화
          </button>
        )}
      </div>

      {list.status === "error" && !list.data ? (
        <div className="adm-table-wrap">
          <ErrorState error={list.error} onRetry={list.reload} />
        </div>
      ) : !list.data ? (
        <LoadingRows cols={7} />
      ) : list.data.items.length === 0 ? (
        <div className="adm-table-wrap">
          <EmptyState title="조건에 맞는 예매가 없습니다">전화번호는 4자리 이상 입력하세요. 하이픈은 무시합니다.</EmptyState>
        </div>
      ) : (
        <>
          <p className="muted" style={{ fontSize: 12.5, margin: "0 0 8px" }}>
            전체 예매 중 {list.data.total.toLocaleString("ko-KR")}건
          </p>
          <div className="adm-table-wrap" aria-busy={list.status === "loading"}>
            <table className="adm-table adm-table-cards adm-table-click">
              <thead>
                <tr>
                  <th>예매자</th>
                  <th>상태</th>
                  <th>회차 · 좌석</th>
                  <th className="num">금액</th>
                  <th>예매번호</th>
                  <th>예매 시각</th>
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((o) => (
                  <tr key={o.id} onClick={() => router.push(open(o.id))}>
                    <td className="adm-card-title">
                      <Link href={`/admin/orders/${o.id}`} className="adm-row-link" onClick={(e) => { e.preventDefault(); e.stopPropagation(); router.push(open(o.id)); }}>
                        <b>{o.fullName}</b>
                      </Link>
                      <div className="muted mono" style={{ fontSize: 12 }}>
                        {o.fullPhone}
                      </div>
                    </td>
                    <td data-label="상태">
                      <BookingStateBadge state={o.state} />
                      {o.flags.map((f) => (
                        <span key={f} className="adm-badge" data-tone={f === "SEAT_CHANGED" ? "blue" : "red"} style={{ marginLeft: 4 }}>
                          {FLAG_LABEL[f]}
                        </span>
                      ))}
                    </td>
                    <td data-label="회차 · 좌석">
                      {sessionLabel(o.sessionId)}
                      <div className="muted" style={{ fontSize: 12 }}>
                        {o.seatLabels.slice(0, 3).join(", ")}
                        {o.seatLabels.length > 3 ? ` 외 ${o.seatLabels.length - 3}석` : ""}
                        {o.activeSeatCount !== o.seatCount ? ` (유효 ${o.activeSeatCount}/${o.seatCount})` : ""}
                      </div>
                    </td>
                    <td className="num" data-label="금액">
                      {formatWon(o.totalAmount)}
                    </td>
                    <td className="mono" data-label="예매번호">
                      {o.orderNumber}
                    </td>
                    <td data-label="예매 시각">{formatDateTime(o.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination offset={offset} limit={LIMIT} count={list.data.items.length} hasMore={offset + LIMIT < list.data.total} onChange={(o) => q.set({ offset: o || null }, false)} />
        </>
      )}
    </>
  );
}
