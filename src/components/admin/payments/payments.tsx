"use client";

import { TECH_CRUMB } from "../settings/ops-settings";
import { Select } from "../ui/select";
import { useAdminApi } from "../api/context";
import Link, { useAdminRouter } from "../ui/link";
import { useParams } from "next/navigation";
import { PAGE_SIZE_DEFAULT } from "../api/endpoints";
import { PAYMENT_ROLES, PAYMENT_STATUSES } from "../api/types";
import { formatDateTime, formatWon, UUID_RE } from "../model/format";
import { CASE_SEVERITY, CASE_STATUS, CASE_TYPE, LOG_SOURCE, PAYMENT_METHOD, PAYMENT_ROLE, PAYMENT_STATUS, labelOf, textOf } from "../model/labels";
import { useAsync } from "../ui/hooks";
import { Callout, EmptyState, ErrorState, IdText, LoadingBlock, LoadingRows, PageHeader, Pagination, StatusBadge } from "../ui/primitives";
import { oneOf, parseOffset, useQueryState } from "../ui/query-state";

export function PaymentsList() {
  const api = useAdminApi();
  const router = useAdminRouter();
  const q = useQueryState();
  const status = oneOf(q.get("status"), PAYMENT_STATUSES);
  const role = oneOf(q.get("role"), PAYMENT_ROLES);
  const orderId = UUID_RE.test(q.get("orderId")) ? q.get("orderId") : null;
  const offset = parseOffset(q.get("offset"));
  const list = useAsync(() => api.payments({ status, role, orderId, offset, limit: PAGE_SIZE_DEFAULT }), [status, role, orderId, offset]);

  return (
    <>
      <PageHeader crumbs={[TECH_CRUMB]} title="결제 원장(기술 진단)" description="PG 결제 키·원문 응답은 표시하지 않습니다. 결과 미확인 결제는 확인 필요 사안에서 재조회합니다." />
      <div className="adm-filters">
        <div className="adm-filter">
          <span>상태</span>
          <div className="adm-chips">
            <button type="button" className="adm-chip" aria-pressed={!status} onClick={() => q.set({ status: null })}>
              전체
            </button>
            {PAYMENT_STATUSES.map((s) => (
              <button key={s} type="button" className="adm-chip" aria-pressed={status === s} onClick={() => q.set({ status: s })}>
                {labelOf(PAYMENT_STATUS, s).label}
              </button>
            ))}
          </div>
        </div>
        <label className="adm-filter">
          <span>결제 역할</span>
          <Select className="adm-select" value={role ?? ""} onChange={(e) => q.set({ role: e.target.value || null })}>
            <option value="">전체</option>
            {PAYMENT_ROLES.map((r) => (
              <option key={r} value={r}>
                {labelOf(PAYMENT_ROLE, r).label}
              </option>
            ))}
          </Select>
        </label>
        {orderId && (
          <button type="button" className="adm-btn adm-btn-ghost" onClick={() => q.set({ orderId: null })}>
            주문 {orderId.slice(0, 8)} 필터 해제
          </button>
        )}
      </div>
      {list.status === "error" ? (
        <div className="adm-table-wrap">
          <ErrorState error={list.error} onRetry={list.reload} />
        </div>
      ) : !list.data ? (
        <LoadingRows cols={8} />
      ) : list.data.items.length === 0 ? (
        <div className="adm-table-wrap">
          <EmptyState title="조건에 맞는 결제가 없습니다" />
        </div>
      ) : (
        <>
          <div className="adm-table-wrap" aria-busy={list.status === "loading"}>
            <table className="adm-table">
              <thead>
                <tr>
                  <th>결제</th>
                  <th>상태</th>
                  <th>역할</th>
                  <th>수단</th>
                  <th className="num">요청</th>
                  <th className="num">승인</th>
                  <th className="num">환불 누적</th>
                  <th>주문</th>
                  <th>생성</th>
                  <th>최근 검증</th>
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((p) => (
                  <tr key={p.id} className="adm-row-link" onClick={() => router.push(`/admin/payments/${p.id}`)}>
                    <td>
                      <IdText id={p.id} href={`/admin/payments/${p.id}`} />
                    </td>
                    <td>
                      <StatusBadge map={PAYMENT_STATUS} value={p.status} />
                    </td>
                    <td>{p.role ? <StatusBadge map={PAYMENT_ROLE} value={p.role} /> : "—"}</td>
                    <td>{textOf(PAYMENT_METHOD, p.methodType)}</td>
                    <td className="num">{formatWon(p.requestedAmount)}</td>
                    <td className="num">{formatWon(p.approvedAmount)}</td>
                    <td className="num">{formatWon(p.refundedAmount)}</td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <IdText id={p.orderId} href={`/admin/orders/${p.orderId}`} />
                    </td>
                    <td className="time">{formatDateTime(p.createdAt)}</td>
                    <td className="time">{formatDateTime(p.lastVerifiedAt)}</td>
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

export function PaymentDetailView() {
  const api = useAdminApi();
  const { id } = useParams<{ id: string }>();
  const d = useAsync(() => api.payment(id), [id]);
  const p = d.data;
  const cases = useAsync(() => (p ? api.reviewCases({ orderId: p.orderId, limit: 100 }) : Promise.resolve(null)), [p?.orderId]);

  if (d.status === "error" && !p) return <ErrorState error={d.error} onRetry={d.reload} title="결제를 불러오지 못했습니다" />;
  if (!p) return <LoadingBlock />;
  const related = cases.data?.items.filter((c) => c.paymentId === p.id || c.paymentId === null) ?? [];

  return (
    <>
      <PageHeader
        crumbs={[TECH_CRUMB, { href: "/admin/payments", label: "결제 원장" }]}
        title={
          <span style={{ display: "inline-flex", gap: 10, alignItems: "center" }}>
            {formatWon(p.approvedAmount ?? p.requestedAmount)}
            <StatusBadge map={PAYMENT_STATUS} value={p.status} />
            {p.role && <StatusBadge map={PAYMENT_ROLE} value={p.role} />}
          </span>
        }
        description={<span className="mono">{p.id}</span>}
        actions={
          <>
            <button type="button" className="adm-btn" onClick={d.reload} disabled={d.status === "loading"}>
              새로고침
            </button>
            <Link className="adm-btn" href={`/admin/orders/${p.orderId}`}>
              예매 상세에서 처리
            </Link>
          </>
        }
      />
      {p.status === "UNKNOWN" && (
        <Callout tone="amber" title="결제 결과 미확인">
          서버의 자동 복구 작업이 PG 재조회를 계속합니다. 30분 이상 지속되면 확인 필요 사안이 생성되며, 그 사안에서 재조회를 요청할 수 있습니다. 콘솔에서 결제 결과를 수동으로 확정하는 기능은 없습니다.
        </Callout>
      )}
      <div className="adm-grid-2">
        <div>
          <section className="adm-panel">
            <div className="adm-panel-head">
              <h2>금액</h2>
            </div>
            <div className="adm-panel-body">
              <dl className="adm-dl">
                <dt>요청 금액</dt>
                <dd className="num">{formatWon(p.requestedAmount)}</dd>
                <dt>승인 금액</dt>
                <dd className="num">{formatWon(p.approvedAmount)}</dd>
                <dt>환불 누적</dt>
                <dd className="num">{formatWon(p.refundedAmount)}</dd>
                <dt>통화</dt>
                <dd>{p.currency}</dd>
              </dl>
            </div>
          </section>
          <section className="adm-panel">
            <div className="adm-panel-head">
              <h2>결제 상태 변경 이력</h2>
            </div>
            <div className="adm-panel-body">
              {p.logs.length === 0 ? (
                <span className="muted">기록이 없습니다.</span>
              ) : (
                <ol className="adm-timeline">
                  {[...p.logs].reverse().map((l) => (
                    <li key={l.id}>
                      {l.fromStatus ? `${labelOf(PAYMENT_STATUS, l.fromStatus).label} → ` : ""}
                      <strong>{labelOf(PAYMENT_STATUS, l.toStatus).label}</strong>
                      <span className="muted"> · {textOf(LOG_SOURCE, l.source)}</span>
                      <time>{formatDateTime(l.createdAt, true)}</time>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </section>
          <section className="adm-panel">
            <div className="adm-panel-head">
              <h2>연관 확인 필요 사안</h2>
            </div>
            {cases.status === "error" ? (
              <ErrorState error={cases.error} onRetry={cases.reload} />
            ) : !cases.data ? (
              <LoadingBlock />
            ) : related.length === 0 ? (
              <div className="adm-panel-body muted">이 결제와 연결된 사안이 없습니다.</div>
            ) : (
              <div className="adm-table-wrap">
                <table className="adm-table">
                  <tbody>
                    {related.map((c) => (
                      <tr key={c.id}>
                        <td>
                          <Link className="adm-link" href={`/admin/review-cases/${c.id}`}>
                            {CASE_TYPE[c.caseType] ?? c.caseType}
                          </Link>
                        </td>
                        <td>
                          <StatusBadge map={CASE_SEVERITY} value={c.severity} />
                        </td>
                        <td>
                          <StatusBadge map={CASE_STATUS} value={c.status} />
                        </td>
                        <td className="time">{formatDateTime(c.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
        <aside>
          <section className="adm-panel">
            <div className="adm-panel-head">
              <h2>결제 정보</h2>
            </div>
            <div className="adm-panel-body">
              <dl className="adm-dl">
                <dt>PG</dt>
                <dd>{p.provider}</dd>
                <dt>수단</dt>
                <dd>{textOf(PAYMENT_METHOD, p.methodType)}</dd>
                <dt>카드사</dt>
                <dd>{p.cardCompany ?? "—"}</dd>
                <dt>간편결제</dt>
                <dd>{p.easyPayProvider ?? "—"}</dd>
                <dt>생성</dt>
                <dd>{formatDateTime(p.createdAt, true)}</dd>
                <dt>승인</dt>
                <dd>{formatDateTime(p.approvedAt, true)}</dd>
                <dt>최근 검증</dt>
                <dd>{formatDateTime(p.lastVerifiedAt, true)}</dd>
                <dt>주문</dt>
                <dd>
                  <IdText id={p.orderId} href={`/admin/orders/${p.orderId}`} />
                </dd>
              </dl>
            </div>
          </section>
        </aside>
      </div>
    </>
  );
}
