"use client";

import { AppliedChips, FilterPanel, FilterToggle, QuickTabs, SearchField } from "./search-ui";
import { withFrom } from "../model/back";
import { Select } from "../ui/select";
import { useEffect, useState } from "react";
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
const LIVE_TAB_STATUS: string[] = ["PAID", "REVIEW_REQUIRED", "REFUNDED"];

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
  const [panel, setPanel] = useState(false);

  const list = useAsync(() => api.orders({ status, orderNumber, sessionId, offset, limit: PAGE_SIZE_DEFAULT }), [status, orderNumber, sessionId, offset]);
  useEffect(()=>{const timer=window.setInterval(()=>{if(document.visibilityState==="visible")list.reload();},10000);return ()=>window.clearInterval(timer);},[list.reload]);
  const sessionLabel = (id: string) => {
    const s = dir.byId.get(id);
    return s ? `${s.index}회 · ${s.short}` : null;
  };

  function search() {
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
        description="예매번호로 찾거나 상태·회차로 좁혀 봅니다. 이름·연락처 검색은 서버 검색 기능(BE-20·BE-36) 연결 후 제공합니다."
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
      <div className="adm-finder">
        <div className="adm-finder-top">
          <SearchField
            value={draft}
            onChange={setDraft}
            onSubmit={() => search()}
            onClear={() => {
              setDraft("");
              setDraftError(null);
              q.set({ orderNumber: null });
            }}
            placeholder="예매번호 검색 (이름·연락처 검색은 서버 지원 후)"
            label="예매번호 검색"
          >
            <FilterToggle count={status && !LIVE_TAB_STATUS.includes(status) ? 1 : 0} open={panel} onToggle={() => setPanel(!panel)} />
          </SearchField>
          <FilterPanel open={panel} onClose={() => setPanel(false)} onReset={() => q.set({ status: null })}>
            <div className="adm-filter">
              <span>세부 주문 상태</span>
              <Select className="adm-select" aria-label="세부 주문 상태" value={status ?? ""} onChange={(e) => q.set({ status: e.target.value || null })}>
                <option value="">전체</option>
                {ORDER_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {labelOf(ORDER_STATUS, s).label}
                  </option>
                ))}
              </Select>
            </div>
            <p className="muted adm-fpanel-note">운영 서버는 예매번호·주문 상태·회차 조회만 지원합니다. 예매 기간·특수 상태·‘처리 필요’ 통합 조회는 서버 기능(BE-34·BE-36) 연결 후 제공합니다.</p>
          </FilterPanel>
        </div>
        <div className="adm-finder-bar">
          <QuickTabs
            label="주문 상태"
            value={status && LIVE_TAB_STATUS.includes(status) ? status : "all"}
            onChange={(k) => q.set({ status: k === "all" ? null : k })}
            tabs={[
              { key: "all", label: "전체" },
              { key: "PAID", label: "예매 완료" },
              { key: "REVIEW_REQUIRED", label: "검토 필요", hint: "서버가 자동 확정하지 못한 주문(운영 서버에는 통합 ‘처리 필요’ 조회가 없습니다 — BE-34)" },
              { key: "REFUNDED", label: "환불 완료" },
            ]}
          />
          <Select className="adm-select adm-finder-session" aria-label="공연 회차" value={sessionId ?? ""} onChange={(e) => q.set({ sessionId: e.target.value || null })}>
            <option value="">전체 회차</option>
            {sessionId && !dir.byId.has(sessionId) && <option value={sessionId}>목록에 없는 회차</option>}
            {dir.sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.index}회 · {s.short}
              </option>
            ))}
          </Select>
        </div>
        <AppliedChips
          items={[
            ...(orderNumber ? [{ key: "n", label: `예매번호: ${orderNumber}`, onRemove: () => (setDraft(""), q.set({ orderNumber: null })) }] : []),
            ...(status && !LIVE_TAB_STATUS.includes(status) ? [{ key: "s", label: `상태: ${labelOf(ORDER_STATUS, status).label}`, onRemove: () => q.set({ status: null }) }] : []),
          ]}
          onReset={() => {
            setDraft("");
            q.set({ status: null, orderNumber: null, sessionId: null });
          }}
        />
      </div>
      {list.data && <p className="adm-result-count" aria-live="polite">검색 결과 {list.data.items.length}{list.data.hasMore ? "+" : ""}건(이 페이지)</p>}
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
                      {o.customerPhone ? (o.contactUnmasked?o.customerPhone:`끝자리 ${o.customerPhone.slice(-4)}`) : <span className="muted">—</span>}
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
