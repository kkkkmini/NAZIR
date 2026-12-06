"use client";

import { useAdminApi, useOps } from "../api/context";
import { OpsDashboard } from "./ops-dashboard";
import { SessionSalesTable } from "./parts";
import { PAGE_SIZE_MAX } from "../api/endpoints";
import type { Page } from "../api/types";
import { boundedCount, percent } from "../model/format";
import { useAdminSession } from "../shell/session";
import { useAsync } from "../ui/hooks";
import Link from "../ui/link";
import { ErrorState, LoadingRows, PageHeader, StaleNotice } from "../ui/primitives";
import { useSessionDirectory } from "../ui/sessions";

interface Queue {
  key: string;
  label: string;
  note: string;
  href: string;
  load: () => Promise<Page<unknown> | { items: unknown[]; hasMore?: boolean }>;
  show?: boolean;
  tone: "red" | "amber" | "blue";
}

function QueueRow({ q }: { q: Queue }) {
  const r = useAsync(() => q.load(), [q.key]);
  // 0건은 그리지 않는다(2차 검수). 확인 불가는 숨기지 않고 표시한다.
  if (r.data && r.data.items.length === 0) return null;
  const value = r.status === "error" ? "확인 불가" : r.data ? boundedCount({ items: r.data.items, hasMore: "hasMore" in r.data ? !!r.data.hasMore : false }) : "…";
  return (
    <li>
      <Link className="adm-task" href={q.href} data-tone={q.tone === "red" ? "red" : "gray"}>
        <span className="adm-task-text">
          <b>{q.label}</b>
          {r.status === "error" && <small>권한 또는 연결을 확인하세요</small>}
        </span>
        <span className="adm-task-count">{value}</span>
      </Link>
    </li>
  );
}

/**
 * 대시보드. 실서버는 공개 카탈로그의 회차별 정확 좌석 수만 쓴다(판매량·예매율·회차표).
 * 판매액·일별 추이는 집계 API(BE-08·28)가 없어 그래프·숫자를 만들지 않는다. 데모는 OpsDashboard.
 */
export function Dashboard() {
  const ops = useOps();
  return ops ? <OpsDashboard /> : <LiveDashboard />;
}

function LiveDashboard() {
  const { can } = useAdminSession();
  const api = useAdminApi();
  const dir = useSessionDirectory();
  const queues: Queue[] = [
    { key: "cases-critical", label: "긴급 확인 필요 사안", note: "", href: "/admin/review-cases?status=OPEN&severity=CRITICAL", load: () => api.reviewCases({ status: "OPEN", severity: "CRITICAL", limit: PAGE_SIZE_MAX }), tone: "red" },
    { key: "refund-requested", label: "환불 요청", note: "", href: "/admin/refunds?status=REQUESTED", load: () => api.refunds({ status: "REQUESTED", limit: PAGE_SIZE_MAX }), tone: "amber" },
    { key: "refund-verifying", label: "환불 확인 중", note: "", href: "/admin/refunds?status=VERIFYING", load: () => api.refunds({ status: "VERIFYING", limit: PAGE_SIZE_MAX }), tone: "amber" },
    { key: "pay-unknown", label: "결제 결과 미확인 예매", note: "", href: "/admin/orders?status=PAYMENT_UNKNOWN", load: () => api.orders({ status: "PAYMENT_UNKNOWN", limit: PAGE_SIZE_MAX }), tone: "red" },
    { key: "orders-review", label: "확인 필요 예매", note: "", href: "/admin/orders?status=REVIEW_REQUIRED", load: () => api.orders({ status: "REVIEW_REQUIRED", limit: PAGE_SIZE_MAX }), tone: "red" },
    { key: "cases-open", label: "기타 확인 필요 사안", note: "", href: "/admin/review-cases?status=OPEN", load: () => api.reviewCases({ status: "OPEN", limit: PAGE_SIZE_MAX }), tone: "blue" },
    {
      key: "outbox-dead",
      label: "명단(Sheets) 반영 실패",
      note: "",
      href: "/admin/sheets",
      load: () => api.deadOutbox(PAGE_SIZE_MAX).then((r) => ({ items: r.items, hasMore: r.items.length >= PAGE_SIZE_MAX })),
      show: can("OUTBOX_RETRY"),
      tone: "blue",
    },
  ];
  const sessions = dir.sessions;
  const total = sessions.reduce((a, s) => ({ sold: a.sold + s.seats.sold, open: a.open + s.seats.total - s.seats.blocked }), { sold: 0, open: 0 });
  const rate = percent(total.sold, total.open);
  const show = sessions[0]?.show;

  return (
    <>
      <PageHeader
        title="대시보드"
        actions={
          <button type="button" className="adm-btn adm-btn-sm" onClick={dir.reload} disabled={dir.status === "loading"}>
            {dir.status === "loading" ? "갱신 중…" : "새로고침"}
          </button>
        }
      />
      <StaleNotice state={dir} onRetry={dir.reload} what="판매 현황" />
      {show && (
        <div className="adm-show-line">
          <h2>{show.title}</h2>
          <span>{sessions.length}회차</span>
        </div>
      )}
      <div className="adm-metrics">
        <section className="adm-metric">
          <div className="adm-metric-head">
            <h3>판매량</h3>
          </div>
          <div className="adm-metric-value">
            {dir.data ? total.sold.toLocaleString("ko-KR") : "…"}
            <small>매</small>
          </div>
          <p className="adm-metric-sub">누적 판매 · 일별 추이는 집계 API 연결 후 표시</p>
        </section>
        <section className="adm-metric">
          <div className="adm-metric-head">
            <h3>예매율</h3>
          </div>
          <div className="adm-metric-value">
            {rate === null ? "—" : rate.toLocaleString("ko-KR")}
            <small>%</small>
          </div>
          <p className="adm-metric-sub">
            판매 {total.sold.toLocaleString("ko-KR")} / 판매 개방 {total.open.toLocaleString("ko-KR")}석(차단·사석 제외)
          </p>
        </section>
        <section className="adm-metric" data-off="true">
          <div className="adm-metric-head">
            <h3>티켓 판매액</h3>
          </div>
          <div className="adm-metric-value adm-metric-muted">집계 미연결</div>
          <p className="adm-metric-sub">판매액 집계 API(BE-08·28) 준비 전 — 목록 일부로 계산하지 않습니다</p>
        </section>
      </div>
      <div className="adm-dash-split">
        <section>
          <div className="adm-sec-head">
            <h2>회차별 판매 현황</h2>
          </div>
          {dir.status === "error" && !dir.data ? (
            <ErrorState error={dir.error} onRetry={dir.reload} title="회차 현황을 불러오지 못했습니다" />
          ) : !dir.data ? (
            <LoadingRows rows={6} cols={4} />
          ) : (
            <SessionSalesTable rows={sessions.map((s) => ({ id: s.id, startsAt: s.startsAt, sold: s.seats.sold, open: s.seats.total - s.seats.blocked, available: s.seats.available, held: s.seats.held }))} />
          )}
        </section>
        <section>
          <div className="adm-sec-head">
            <h2>처리 필요 업무</h2>
          </div>
          <ul className="adm-tasks">
            {queues
              .filter((q) => q.show !== false)
              .map((q) => (
                <QueueRow key={q.key} q={q} />
              ))}
          </ul>
        </section>
      </div>
    </>
  );
}
