"use client";

import { withFrom } from "../model/back";
import { Select } from "../ui/select";
import { useState, type FormEvent } from "react";
import { useAdminApi, useOps } from "../api/context";
import { BookingSearch } from "./booking-search";
import { PAGE_SIZE_DEFAULT } from "../api/endpoints";
import { ORDER_STATUSES } from "../api/types";
import { formatDateTime, formatWon, ORDER_NUMBER_RE, UUID_RE } from "../model/format";
import { ORDER_STATUS, labelOf } from "../model/labels";
import { useAsync } from "../ui/hooks";
import Link, { useAdminRouter } from "../ui/link";
import { Callout, EmptyState, ErrorState, freshLabel, LoadingRows, PageHeader, Pagination, StaleNotice, StatusBadge } from "../ui/primitives";
import { oneOf, parseOffset, useQueryState } from "../ui/query-state";
import { useSessionDirectory } from "../ui/sessions";

/** 주문 목록. 고객 문의 대응 순서(주문번호 → 상태 → 예매자 → 회차·금액)로 열을 둔다. 고객 정보는 서버 마스킹 값만. */
export function OrdersList() {
  return useOps() ? <BookingSearch /> : <LiveOrdersList />;
}

/** 실서버: 서버가 지원하는 주문번호·상태·회차 조회만. 이름·전화번호 검색은 서버 검색 API(BE-20) 전까지 제공하지 않는다. */
function LiveOrdersList() {
  const api = useAdminApi();
  const router = useAdminRouter();
  const q = useQueryState();
  const dir = useSessionDirectory();
  const status = oneOf(q.get("status"), ORDER_STATUSES);
  const orderNumber = ORDER_NUMBER_RE.test(q.get("orderNumber")) ? q.get("orderNumber") : null;
  const sessionId = UUID_RE.test(q.get("sessionId")) ? q.get("sessionId") : null;
  const offset = parseOffset(q.get("offset"));
  const [draft, setDraft] = useState(orderNumber ?? "");
  const [draftError, setDraftError] = useState<string | null>(null);

  const list = useAsync(() => api.orders({ status, orderNumber, sessionId, offset, limit: PAGE_SIZE_DEFAULT }), [status, orderNumber, sessionId, offset]);
  const sessionLabel = (id: string) => {
    const s = dir.byId.get(id);
    return s ? `${s.index}회 · ${s.short}` : null;
  };

  function search(e: FormEvent) {
    e.preventDefault();
    const v = draft.trim();
    if (v && !ORDER_NUMBER_RE.test(v)) {
      setDraftError("주문번호는 영문·숫자·-·_ 40자 이내입니다.");
      return;
    }
    setDraftError(null);
    q.set({ orderNumber: v || null });
  }

  return (
    <>
      <PageHeader
        title="예매 관리"
        description="예매번호로 찾거나 상태·회차로 좁혀 봅니다. 이름·전화번호 검색은 서버 검색 기능(BE-20)이 연결되면 제공합니다. 고객 정보는 서버가 가린 값으로 표시합니다."
        actions={
          <>
            <span className="adm-fresh" style={{ alignSelf: "center" }}>
              {list.status === "loading" ? "조회 중…" : freshLabel(list.updatedAt)}
            </span>
            <button type="button" className="adm-btn" onClick={list.reload} disabled={list.status === "loading"}>
              새로고침
            </button>
          </>
        }
      />
      <form className="adm-filters" onSubmit={search} role="search">
        <label className="adm-filter">
          <span>주문번호</span>
          <input className="adm-input mono" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="예: NZ-202612-000123" maxLength={40} aria-invalid={!!draftError} />
        </label>
        <label className="adm-filter">
          <span>상태</span>
          <Select className="adm-select" value={status ?? ""} onChange={(e) => q.set({ status: e.target.value || null })}>
            <option value="">전체</option>
            {ORDER_STATUSES.map((s) => (
              <option key={s} value={s}>
                {labelOf(ORDER_STATUS, s).label}
              </option>
            ))}
          </Select>
        </label>
        <label className="adm-filter">
          <span>회차</span>
          <Select className="adm-select" value={sessionId ?? ""} onChange={(e) => q.set({ sessionId: e.target.value || null })}>
            <option value="">전체 회차</option>
            {sessionId && !dir.byId.has(sessionId) && <option value={sessionId}>목록에 없는 회차</option>}
            {dir.sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.index}회 · {s.short}
              </option>
            ))}
          </Select>
        </label>
        <button className="adm-btn adm-btn-primary" type="submit">
          검색
        </button>
        {(status || orderNumber || sessionId) && (
          <button
            className="adm-btn adm-btn-ghost"
            type="button"
            onClick={() => {
              setDraft("");
              q.set({ status: null, orderNumber: null, sessionId: null });
            }}
          >
            조건 초기화
          </button>
        )}
      </form>
      {draftError && <Callout tone="red">{draftError}</Callout>}
      <StaleNotice state={list} onRetry={list.reload} what="주문 목록" />
      {list.status === "error" && !list.data ? (
        <div className="adm-table-wrap">
          <ErrorState error={list.error} onRetry={list.reload} />
        </div>
      ) : !list.data ? (
        <LoadingRows cols={7} />
      ) : list.data.items.length === 0 ? (
        <div className="adm-table-wrap">
          <EmptyState title="조건에 맞는 주문이 없습니다">{orderNumber ? "주문번호는 정확히 일치해야 합니다. 이름·전화번호로는 찾을 수 없습니다." : null}</EmptyState>
        </div>
      ) : (
        <>
          <div className="adm-table-wrap" aria-busy={list.status === "loading"}>
            <table className="adm-table adm-table-cards">
              <thead>
                <tr>
                  <th>주문번호</th>
                  <th>상태</th>
                  <th>예매자</th>
                  <th>연락처</th>
                  <th>회차</th>
                  <th className="num">결제 금액</th>
                  <th>주문 시각</th>
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((o) => (
                  <tr key={o.id} className="adm-row-link" onClick={() => router.push(withFrom(`/admin/orders/${o.id}`, `/admin/orders${window.location.search}`))}>
                    <td className="adm-card-title">
                      <Link className="adm-link mono" href={`/admin/orders/${o.id}`} onClick={(e) => { e.preventDefault(); e.stopPropagation(); router.push(withFrom(`/admin/orders/${o.id}`, `/admin/orders${window.location.search}`)); }}>
                        {o.orderNumber}
                      </Link>
                      <span className="adm-only-mobile">
                        <StatusBadge map={ORDER_STATUS} value={o.status} />
                      </span>
                    </td>
                    <td data-label="상태" className="adm-hide-mobile">
                      <StatusBadge map={ORDER_STATUS} value={o.status} />
                    </td>
                    <td data-label="예매자">{o.customerName ?? <span className="muted">—</span>}</td>
                    <td data-label="연락처" className="mono">
                      {o.customerPhone ? `끝자리 ${o.customerPhone.slice(-4)}` : <span className="muted">—</span>}
                    </td>
                    <td data-label="회차">{sessionLabel(o.sessionId) ?? <span className="muted">확인 중</span>}</td>
                    <td data-label="금액" className="num">
                      {formatWon(o.totalAmount)}
                    </td>
                    <td data-label="주문" className="time">
                      {formatDateTime(o.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination offset={offset} limit={list.data.limit} count={list.data.items.length} hasMore={list.data.hasMore} onChange={(o) => q.set({ offset: o || null }, false)} />
        </>
      )}
    </>
  );
}
