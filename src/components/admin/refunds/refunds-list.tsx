"use client";

import { TECH_CRUMB } from "../settings/ops-settings";
import { useAdminApi } from "../api/context";
import { PAGE_SIZE_DEFAULT } from "../api/endpoints";
import { REFUND_STATUSES } from "../api/types";
import { formatDateTime, formatWon, UUID_RE } from "../model/format";
import { REFUND_STATUS, REFUND_TYPE, labelOf } from "../model/labels";
import { useAsync } from "../ui/hooks";
import { useAdminRouter } from "../ui/link";
import { Callout, EmptyState, ErrorState, freshLabel, IdText, LoadingRows, PageHeader, Pagination, StaleNotice, StatusBadge } from "../ui/primitives";
import { oneOf, parseOffset, useQueryState } from "../ui/query-state";

/** 환불 목록. 단건 상세 API가 없어 처리는 주문 상세의 환불 영역에서 한다(같은 주문의 결제·좌석과 함께 확인). */
export function RefundsList() {
  const api = useAdminApi();
  const router = useAdminRouter();
  const q = useQueryState();
  const status = oneOf(q.get("status"), REFUND_STATUSES);
  const orderId = UUID_RE.test(q.get("orderId")) ? q.get("orderId") : null;
  const offset = parseOffset(q.get("offset"));
  const list = useAsync(() => api.refunds({ status, orderId, offset, limit: PAGE_SIZE_DEFAULT }), [status, orderId, offset]);
  const open = (r: { id: string; orderId: string }) => router.push(`/admin/orders/${r.orderId}?refund=${r.id}`);

  return (
    <>
      <PageHeader
        crumbs={[TECH_CRUMB]}
        title="환불 원장(기술 진단)"
        description="수동 환불 6단계: 요청 기록 → 접수·미사용 확인 → 최고 관리자 승인 → PG 상점관리자에서 실제 취소 → 실행 기록 → 서버 검증. 처리는 주문 상세의 ‘환불’에서 합니다."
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
      <Callout tone="blue">
        이 콘솔은 PG 취소를 자동으로 실행하지 않습니다. 실제 환불은 외부 PG 관리자 화면에서 이루어지고, 콘솔은 그 실행을 기록한 뒤 서버의 PG 조회로 결과를 검증합니다. 차등 수수료는 적용되지 않습니다(좌석 가격 전액).
      </Callout>
      <div className="adm-filters">
        <div className="adm-filter">
          <span>상태</span>
          <div className="adm-chips">
            <button type="button" className="adm-chip" aria-pressed={!status} onClick={() => q.set({ status: null })}>
              전체
            </button>
            {REFUND_STATUSES.map((s) => (
              <button key={s} type="button" className="adm-chip" aria-pressed={status === s} onClick={() => q.set({ status: s })}>
                {labelOf(REFUND_STATUS, s).label}
              </button>
            ))}
          </div>
        </div>
        {orderId && (
          <button type="button" className="adm-btn adm-btn-ghost" onClick={() => q.set({ orderId: null })}>
            주문 {orderId.slice(0, 8)} 필터 해제
          </button>
        )}
      </div>
      <StaleNotice state={list} onRetry={list.reload} what="환불 목록" />
      {list.status === "error" && !list.data ? (
        <div className="adm-table-wrap">
          <ErrorState error={list.error} onRetry={list.reload} />
        </div>
      ) : !list.data ? (
        <LoadingRows cols={7} />
      ) : list.data.items.length === 0 ? (
        <div className="adm-table-wrap">
          <EmptyState title="조건에 맞는 환불이 없습니다">환불 요청은 주문 상세에서 시작합니다.</EmptyState>
        </div>
      ) : (
        <>
          <div className="adm-table-wrap" aria-busy={list.status === "loading"}>
            <table className="adm-table">
              <thead>
                <tr>
                  <th>환불</th>
                  <th>유형</th>
                  <th>상태</th>
                  <th className="num">금액</th>
                  <th>주문</th>
                  <th>결제</th>
                  <th>요청</th>
                  <th>검증</th>
                  <th>완료</th>
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((r) => (
                  <tr key={r.id} className="adm-row-link" onClick={() => open(r)}>
                    <td>
                      <IdText id={r.id} href={`/admin/orders/${r.orderId}?refund=${r.id}`} />
                    </td>
                    <td>{REFUND_TYPE[r.refundType] ?? r.refundType}</td>
                    <td>
                      <StatusBadge map={REFUND_STATUS} value={r.status} />
                    </td>
                    <td className="num">{formatWon(r.totalAmount)}</td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <IdText id={r.orderId} href={`/admin/orders/${r.orderId}`} />
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <IdText id={r.paymentId} href={`/admin/payments/${r.paymentId}`} />
                    </td>
                    <td className="time">{formatDateTime(r.createdAt)}</td>
                    <td className="time">{formatDateTime(r.verifiedAt)}</td>
                    <td className="time">{formatDateTime(r.completedAt)}</td>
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
