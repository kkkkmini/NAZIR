"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { adminApi, PAGE_SIZE_DEFAULT } from "../api/endpoints";
import { ORDER_STATUSES } from "../api/types";
import { formatDateTime, formatWon, ORDER_NUMBER_RE, UUID_RE } from "../model/format";
import { ORDER_STATUS, labelOf } from "../model/labels";
import { useAsync } from "../ui/hooks";
import { Callout, EmptyState, ErrorState, IdText, LoadingRows, PageHeader, Pagination, StatusBadge } from "../ui/primitives";
import { oneOf, parseOffset, useQueryState } from "../ui/query-state";

export function OrdersList() {
  const router = useRouter();
  const q = useQueryState();
  const status = oneOf(q.get("status"), ORDER_STATUSES);
  const orderNumber = ORDER_NUMBER_RE.test(q.get("orderNumber")) ? q.get("orderNumber") : null;
  const sessionId = UUID_RE.test(q.get("sessionId")) ? q.get("sessionId") : null;
  const offset = parseOffset(q.get("offset"));
  const [draft, setDraft] = useState(orderNumber ?? "");
  const [draftError, setDraftError] = useState<string | null>(null);

  const list = useAsync(() => adminApi().orders({ status, orderNumber, sessionId, offset, limit: PAGE_SIZE_DEFAULT }), [status, orderNumber, sessionId, offset]);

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
      <PageHeader title="주문 관리" description="주문번호(정확히 일치)·상태·회차로 조회합니다. 고객 정보는 기본 마스킹됩니다." />
      <form className="adm-filters" onSubmit={search} role="search">
        <label className="adm-filter">
          <span>주문번호</span>
          <input className="adm-input mono" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="예: NZ-202612-000123" maxLength={40} aria-invalid={!!draftError} />
        </label>
        <label className="adm-filter">
          <span>상태</span>
          <select className="adm-select" value={status ?? ""} onChange={(e) => q.set({ status: e.target.value || null })}>
            <option value="">전체</option>
            {ORDER_STATUSES.map((s) => (
              <option key={s} value={s}>
                {labelOf(ORDER_STATUS, s).label}
              </option>
            ))}
          </select>
        </label>
        <button className="adm-btn" type="submit">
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
        {sessionId && (
          <span className="muted" style={{ fontSize: 12.5, alignSelf: "center" }}>
            회차 <span className="mono">{sessionId.slice(0, 8)}</span> 주문만 표시 중
          </span>
        )}
      </form>
      {draftError && <Callout tone="red">{draftError}</Callout>}
      {list.status === "error" ? (
        <div className="adm-table-wrap">
          <ErrorState error={list.error} onRetry={list.reload} />
        </div>
      ) : list.status === "loading" && !list.data ? (
        <LoadingRows cols={7} />
      ) : list.data && list.data.items.length === 0 ? (
        <div className="adm-table-wrap">
          <EmptyState title="조건에 맞는 주문이 없습니다">{orderNumber ? "주문번호는 정확히 일치해야 합니다. 이름·전화번호 검색은 지원하지 않습니다." : null}</EmptyState>
        </div>
      ) : (
        list.data && (
          <>
            <div className="adm-table-wrap" aria-busy={list.status === "loading"}>
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>주문번호</th>
                    <th>상태</th>
                    <th>예매자</th>
                    <th>연락처</th>
                    <th className="num">금액</th>
                    <th>회차</th>
                    <th>생성</th>
                    <th>결제 완료</th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.items.map((o) => (
                    <tr key={o.id} className="adm-row-link" onClick={() => router.push(`/admin/orders/${o.id}`)}>
                      <td>
                        <a className="adm-link mono" href={`/admin/orders/${o.id}`} onClick={(e) => e.stopPropagation()}>
                          {o.orderNumber}
                        </a>
                      </td>
                      <td>
                        <StatusBadge map={ORDER_STATUS} value={o.status} />
                      </td>
                      <td>{o.customerName ?? <span className="muted">—</span>}</td>
                      <td className="mono">{o.customerPhone ?? <span className="muted">—</span>}</td>
                      <td className="num">{formatWon(o.totalAmount)}</td>
                      <td>
                        <IdText id={o.sessionId} />
                      </td>
                      <td className="time">{formatDateTime(o.createdAt)}</td>
                      <td className="time">{formatDateTime(o.paidAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination offset={offset} limit={list.data.limit} count={list.data.items.length} hasMore={list.data.hasMore} onChange={(o) => q.set({ offset: o || null }, false)} />
          </>
        )
      )}
    </>
  );
}
