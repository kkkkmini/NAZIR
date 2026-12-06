"use client";

import { Select } from "../ui/select";
import { useEffect, useRef, useState } from "react";
import { listKey, withFrom } from "../model/back";
import { useOps } from "../api/context";
import type { BookingFlag, BookingStateKey } from "../api/ops";
import { BOOKING_STATE_LABEL, BOOKING_STATE_TONE, QUICK_TAB_LABEL, QUICK_TABS, statesForTab, type QuickTab } from "../model/booking";
import { AppliedChips, FilterPanel, FilterToggle, QuickTabs, SearchField } from "./search-ui";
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
 * 탭 메모리에만 두고, **예매 상세에서 돌아올 때만** 복원한다(R42 6.6). 대시보드·메뉴 등 다른 경로로 새로 들어오면 지운다.
 */
const mem = { q: "", restore: false, listSearch: "" };
const remember = (q: string) => {
  mem.q = q;
};
const markRestore = (search: string) => {
  mem.restore = true;
  mem.listSearch = search;
};
/** 상세로 떠날 때의 목록 조건과 같은 주소로 돌아온 경우에만 복원(대시보드·메뉴 진입은 새 검색). */
const shouldRestore = (search: string) => mem.restore && mem.listSearch === search;
/** 진입 시 한 번: 복원하지 않는 진입이면 이전 검색어를 버린다. */
const settleEntry = (restored: boolean, legacy: boolean) => {
  if (!restored && !legacy) mem.q = "";
  mem.restore = false;
};

const FLAG_FOR_TAB: Record<BookingFlag, QuickTab[]> = { EXCESS_PAYMENT: ["action"], REFUND_FAILED: ["action"], PAYMENT_UNKNOWN_PROLONGED: ["action"], SEAT_CHANGED: ["confirmed", "action", "canceled"] };

export function BookingSearch() {
  const ops = useOps()!;
  const router = useAdminRouter();
  const q = useQueryState();
  const dir = useSessionDirectory();
  const legacyQ = q.get("q");
  const [entry] = useState(() => ({ restored: shouldRestore(q.key), legacy: !!legacyQ }));
  const [text, setText] = useState(() => (legacyQ ? legacyQ.slice(0, 60) : entry.restored ? mem.q : ""));
  const tab = oneOf(q.get("tab"), QUICK_TABS);
  const state = oneOf(q.get("state"), STATES);
  const flag = oneOf(q.get("flag"), FLAGS);
  const sessionId = UUID_RE.test(q.get("sessionId")) ? q.get("sessionId") : null;
  const from = DATE_RE.test(q.get("from")) ? q.get("from") : null;
  const to = DATE_RE.test(q.get("to")) ? q.get("to") : null;
  const offset = parseOffset(q.get("offset"));
  const [draft, setDraft] = useState(text);
  const [panel, setPanel] = useState(false);
  // cacheComponents(Activity)로 목록이 숨겨졌다 다시 보일 때도 이 효과가 다시 실행된다 — 매 진입마다 복원 여부를 판정한다.
  const keyRef = useRef(q.key);
  const firstRef = useRef(true);
  useEffect(() => {
    keyRef.current = q.key;
  });
  useEffect(() => {
    const restored = (firstRef.current && entry.restored) || shouldRestore(keyRef.current);
    firstRef.current = false;
    if (!restored && !entry.legacy && mem.q) {
      setText("");
      setDraft("");
    }
    settleEntry(restored, entry.legacy);
  }, [entry]);
  // 예전 링크·북마크의 ?q= 는 한 번 읽어 메모리로 옮기고 주소에서 지운다.
  useEffect(() => {
    if (!legacyQ) return;
    remember(legacyQ.slice(0, 60));
    q.set({ q: null });
  }, [legacyQ, q]);

  const list = useAsync(() => ops.searchBookings({ q: text, tab, state, flag, sessionId, from, to, offset, limit: LIMIT }), [text, tab, state, flag, sessionId, from, to, offset]);
  const sessionLabel = (id: string) => {
    const s = dir.byId.get(id);
    return s ? `${s.index}회 · ${s.short}` : "—";
  };
  const detailCount = [state, flag, from || to].filter(Boolean).length;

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
    markRestore(q.key);
    return withFrom(`/admin/orders/${id}`, `/admin/orders${window.location.search}`);
  }
  function runSearch(v: string) {
    const t = v.trim().slice(0, 60);
    remember(t);
    setText(t);
    if (offset) q.set({ offset: null });
  }
  // 상호작용 규칙: 탭을 바꾸면 그 탭에서 나올 수 없는 상세 상태·특수 상태를 지운다. 상세 상태·특수 상태를 고르면 맞지 않는 탭은 ‘전체’로 돌린다.
  function pickTab(k: QuickTab | "all") {
    const t = k === "all" ? null : k;
    q.set({ tab: t, state: state && t && !statesForTab(t, STATES).includes(state) ? null : state, flag: flag && t && !FLAG_FOR_TAB[flag].includes(t) ? null : flag });
  }
  function pickState(v: BookingStateKey | null) {
    q.set({ state: v, tab: v && tab && !statesForTab(tab, STATES).includes(v) ? null : tab });
  }
  function pickFlag(v: BookingFlag | null) {
    q.set({ flag: v, tab: v && tab && !FLAG_FOR_TAB[v].includes(tab) ? null : tab });
  }
  function resetDetail() {
    q.set({ state: null, flag: null, from: null, to: null });
  }
  function resetAll() {
    setDraft("");
    runSearch("");
    q.set({ q: null, tab: null, state: null, flag: null, sessionId: null, from: null, to: null });
  }
  const chips = [
    ...(text ? [{ key: "q", label: `검색: ${text}`, onRemove: () => (setDraft(""), runSearch("")) }] : []),
    ...(state ? [{ key: "state", label: `상태: ${BOOKING_STATE_LABEL[state]}`, onRemove: () => q.set({ state: null }) }] : []),
    ...(flag ? [{ key: "flag", label: FLAG_LABEL[flag], onRemove: () => q.set({ flag: null }) }] : []),
    ...(from || to ? [{ key: "date", label: `예매일 ${from ?? "…"} ~ ${to ?? "…"}`, onRemove: () => q.set({ from: null, to: null }) }] : []),
  ];

  return (
    <>
      <PageHeader title="예매 관리" description="이름·연락처·예매번호로 찾고, 결제·환불·좌석 변경을 예매 상세에서 처리합니다." />
      <div className="adm-finder">
        <div className="adm-finder-top">
          <SearchField value={draft} onChange={setDraft} onSubmit={() => runSearch(draft)} onClear={() => (setDraft(""), runSearch(""))} placeholder="이름, 연락처, 예매번호 검색" label="예매 검색">
            <FilterToggle count={detailCount} open={panel} onToggle={() => setPanel(!panel)} />
          </SearchField>
          <FilterPanel open={panel} onClose={() => setPanel(false)} onReset={resetDetail}>
            <div className="adm-filter">
              <span>세부 예매 상태</span>
              <Select className="adm-select" aria-label="세부 예매 상태" value={state ?? ""} onChange={(e) => pickState((e.target.value as BookingStateKey) || null)}>
                <option value="">전체</option>
                {STATES.filter((s) => s !== "UNKNOWN").map((s) => (
                  <option key={s} value={s}>
                    {BOOKING_STATE_LABEL[s]}
                  </option>
                ))}
              </Select>
            </div>
            <div className="adm-filter">
              <span>특수 상태</span>
              <Select className="adm-select" aria-label="특수 상태" value={flag ?? ""} onChange={(e) => pickFlag((e.target.value as BookingFlag) || null)}>
                <option value="">전체</option>
                {FLAGS.map((f) => (
                  <option key={f} value={f}>
                    {FLAG_LABEL[f]}
                  </option>
                ))}
              </Select>
            </div>
            <div className="adm-filter">
              <span>예매 기간</span>
              <div className="adm-daterange">
                <input className="adm-input" type="date" aria-label="예매일 시작" value={from ?? ""} max={to ?? undefined} onChange={(e) => q.set({ from: e.target.value || null })} />
                <span aria-hidden="true">~</span>
                <input className="adm-input" type="date" aria-label="예매일 끝" value={to ?? ""} min={from ?? undefined} onChange={(e) => q.set({ to: e.target.value || null })} />
              </div>
            </div>
            <p className="muted adm-fpanel-note">세부 상태나 특수 상태가 선택한 탭과 맞지 않으면 탭이 ‘전체’로 바뀝니다.</p>
          </FilterPanel>
        </div>
        <div className="adm-finder-bar">
          <QuickTabs
            label="예매 상태"
            value={tab ?? "all"}
            onChange={pickTab}
            tabs={[
              { key: "all", label: QUICK_TAB_LABEL.all },
              { key: "confirmed", label: QUICK_TAB_LABEL.confirmed, hint: "유효 티켓이 있고 처리할 일이 없는 예매(부분 취소 포함)" },
              { key: "action", label: QUICK_TAB_LABEL.action, hint: "환불 요청·실패, 중복 결제, 결제 확인 지연, 금액 불일치 등 직접 처리할 예매" },
              { key: "canceled", label: QUICK_TAB_LABEL.canceled, hint: "전액 환불·결제 전 취소" },
            ]}
          />
          <Select className="adm-select adm-finder-session" aria-label="공연 회차" value={sessionId ?? ""} onChange={(e) => q.set({ sessionId: e.target.value || null })}>
            <option value="">전체 회차</option>
            {dir.sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.index}회 · {s.short}
              </option>
            ))}
          </Select>
        </div>
        <AppliedChips items={chips} onReset={resetAll} />
      </div>
      <p className="adm-result-count" aria-live="polite">
        {list.data && list.status !== "loading" ? `검색 결과 ${list.data.total.toLocaleString("ko-KR")}건` : "검색 중…"}
      </p>

      {list.status === "error" && !list.data ? (
        <div className="adm-table-wrap">
          <ErrorState error={list.error} onRetry={list.reload} />
        </div>
      ) : !list.data ? (
        <LoadingRows cols={7} />
      ) : list.data.items.length === 0 ? (
        <div className="adm-table-wrap">
          <EmptyState title="조건에 맞는 예매가 없습니다">
            {text ? "이름은 정확히, 연락처는 4자리 이상 입력하세요(하이픈 무시). " : ""}
            {chips.length > 0 || tab || sessionId ? (
              <button type="button" className="adm-link" onClick={resetAll}>
                모든 조건 지우기
              </button>
            ) : null}
          </EmptyState>
        </div>
      ) : (
        <>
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
