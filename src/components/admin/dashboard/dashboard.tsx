"use client";

import Link from "next/link";
import { adminApi, PAGE_SIZE_MAX } from "../api/endpoints";
import type { Page } from "../api/types";
import { boundedCount, formatDateTime } from "../model/format";
import { CASE_SEVERITY, CASE_TYPE } from "../model/labels";
import { useAdminSession } from "../shell/session";
import { useAsync } from "../ui/hooks";
import { Callout, ErrorState, IdText, LoadingRows, PageHeader, StatusBadge } from "../ui/primitives";

interface Queue {
  key: string;
  label: string;
  note: string;
  href: string;
  load: () => Promise<Page<unknown> | { items: unknown[]; hasMore?: boolean }>;
  show?: boolean;
}

function QueueCard({ q }: { q: Queue }) {
  const r = useAsync(() => q.load(), [q.key]);
  const value = r.status === "error" ? "확인 불가" : r.data ? boundedCount({ items: r.data.items, hasMore: "hasMore" in r.data ? !!r.data.hasMore : false }) : "…";
  const zero = r.data && r.data.items.length === 0;
  return (
    <Link className="adm-stat" href={q.href} aria-label={`${q.label} ${value}`}>
      <div className="adm-stat-label">{q.label}</div>
      <div className="adm-stat-value" style={zero ? { color: "var(--adm-text-3)" } : undefined}>
        {value}
      </div>
      <div className="adm-stat-note">{r.status === "error" ? "권한 또는 연결을 확인하세요" : q.note}</div>
    </Link>
  );
}

export function Dashboard() {
  const { me, can } = useAdminSession();
  const api = adminApi();
  const queues: Queue[] = [
    { key: "cases-open", label: "미처리 확인 필요 사안", note: "자동 처리 불가 — 확인 필요", href: "/admin/review-cases", load: () => api.reviewCases({ status: "OPEN", limit: PAGE_SIZE_MAX }) },
    { key: "cases-progress", label: "처리 중 사안", note: "담당자 처리 진행", href: "/admin/review-cases?status=IN_PROGRESS", load: () => api.reviewCases({ status: "IN_PROGRESS", limit: PAGE_SIZE_MAX }) },
    { key: "pay-unknown", label: "결과 미확인 결제", note: "자동 재조회 대상", href: "/admin/payments?status=UNKNOWN", load: () => api.payments({ status: "UNKNOWN", limit: PAGE_SIZE_MAX }) },
    { key: "orders-review", label: "확인 필요 주문", note: "결제 예외로 판매 보류", href: "/admin/orders?status=REVIEW_REQUIRED", load: () => api.orders({ status: "REVIEW_REQUIRED", limit: PAGE_SIZE_MAX }) },
    { key: "refund-requested", label: "환불 요청 대기", note: "접수 확인·승인·PG 실행 필요", href: "/admin/refunds?status=REQUESTED", load: () => api.refunds({ status: "REQUESTED", limit: PAGE_SIZE_MAX }) },
    { key: "refund-verifying", label: "환불 검증 중", note: "PG 결과 검증 필요", href: "/admin/refunds?status=VERIFYING", load: () => api.refunds({ status: "VERIFYING", limit: PAGE_SIZE_MAX }) },
    { key: "outbox-dead", label: "Sheets 전송 실패", note: "재전송 검토", href: "/admin/sheets", load: () => api.deadOutbox(PAGE_SIZE_MAX).then((r) => ({ items: r.items, hasMore: r.items.length >= PAGE_SIZE_MAX })), show: can("OUTBOX_RETRY") },
  ];
  const critical = useAsync(() => api.reviewCases({ status: "OPEN", severity: "CRITICAL", limit: 10 }), []);

  return (
    <>
      <PageHeader title="운영 현황" description={`${me.name}님, 지금 처리할 작업입니다. 건수는 조회 시점 기준이며 새로고침하면 갱신됩니다.`} />
      <div className="adm-stat-grid">
        {queues
          .filter((q) => q.show !== false)
          .map((q) => (
            <QueueCard key={q.key} q={q} />
          ))}
      </div>
      <section className="adm-panel">
        <div className="adm-panel-head">
          <h2>긴급 미처리 사안</h2>
          <span className="adm-spacer" />
          <Link className="adm-link" href="/admin/review-cases?severity=CRITICAL" style={{ fontSize: 12.5 }}>
            전체 보기
          </Link>
        </div>
        {critical.status === "error" ? (
          <ErrorState error={critical.error} onRetry={critical.reload} />
        ) : !critical.data ? (
          <LoadingRows rows={3} cols={4} />
        ) : critical.data.items.length === 0 ? (
          <div className="adm-panel-body muted">긴급 미처리 사안이 없습니다.</div>
        ) : (
          <div className="adm-table-wrap">
            <table className="adm-table">
              <tbody>
                {critical.data.items.map((c) => (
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
                      주문 <IdText id={c.orderId} href={c.orderId ? `/admin/orders/${c.orderId}` : undefined} />
                    </td>
                    <td className="time">{formatDateTime(c.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <Callout tone="blue">
        매출·판매 통계는 전용 집계 API가 준비되지 않아 표시하지 않습니다. 목록 일부로 전체 통계를 계산하지 않습니다. 회차별 좌석 현황은 <Link className="adm-link" href="/admin/shows">공연·회차</Link>에서 확인하세요.
      </Callout>
    </>
  );
}
