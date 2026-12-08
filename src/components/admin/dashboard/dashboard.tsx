"use client";

import { useAdminApi, useOps } from "../api/context";
import { OpsDashboard, SalesMetrics } from "./ops-dashboard";
import { adminClient } from "../api/client";
import { SessionSalesTable,TaskList } from "./parts";
import { PAGE_SIZE_MAX } from "../api/endpoints";
import type { Page } from "../api/types";
import { boundedCount } from "../model/format";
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
 * 판매액·기간 그래프는 인증된 티켓 집계를 사용한다.
 */
export function Dashboard({manualTransfer=false}:{manualTransfer?:boolean}={}) {
  const ops = useOps();
  return ops ? <OpsDashboard /> : <LiveDashboard manualTransfer={manualTransfer}/>;
}

function LiveDashboard({manualTransfer}:{manualTransfer:boolean}) {
  const { can,me } = useAdminSession();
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
  const sales = useAsync(() => api.ticketSales(), [api]);
  const work=useAsync(()=>manualTransfer&&me.role==="SUPER_ADMIN"?adminClient().request<{reported:number;due:number;unresolved:number;refunds:number;pending:number;requests:number}>("/admin/manual-transfer/work-counts"):Promise.resolve(null),[manualTransfer,me.role]);
  const reload = () => {
    work.reload();
    dir.reload();
    sales.reload();
  };
  const show = sessions[0]?.show;

  return (
    <>
      <PageHeader
        title="대시보드"
        actions={
          <button type="button" className="adm-btn adm-btn-sm" onClick={reload} disabled={dir.status === "loading" || sales.status === "loading"}>
            {dir.status === "loading" || sales.status === "loading" ? "갱신 중…" : "새로고침"}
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
      {manualTransfer&&<section className="adm-panel adm-work-overview"><div className="adm-panel-head"><h2>오늘 처리할 업무</h2><span className="adm-spacer"/><Link className="adm-link" href="/admin/deposits">업무 전체 보기</Link></div><div className="adm-panel-body"><>{me.role!=="SUPER_ADMIN"?<p>입금 업무는 테스트 최고관리자에게 제공됩니다.</p>:work.status==="error"?<ErrorState error={work.error} onRetry={work.reload}/>:work.status==="loading"||!work.data?<LoadingRows rows={4} cols={2}/>:<TaskList tasks={([{key:"reported",label:"입금 확인 대기"},{key:"due",label:"미입금 만료 대상"},{key:"unresolved",label:"미정리 입금 예외"},{key:"refunds",label:"환불 진행"}] as const).map(t=>({key:t.key,label:t.label,hint:null,count:work.data![t.key],tone:work.data![t.key]>0&&t.key!=="due"?"red":"gray",href:"/admin/deposits?view="+t.key}))}/>}</></div></section>}
      <StaleNotice state={sales} onRetry={sales.reload} what="티켓 집계" />
      {sales.status === "error" && !sales.data ? (
        <ErrorState error={sales.error} onRetry={sales.reload} title="티켓 집계를 불러오지 못했습니다" />
      ) : sales.data && dir.data ? (
        <SalesMetrics data={{ ...sales.data, soldTickets: total.sold, openSeats: total.open }} />
      ) : !sales.data || dir.status === "loading" ? (
        <LoadingRows rows={1} cols={3} />
      ) : null}
      <div className={manualTransfer?"adm-manual-sales":"adm-dash-split"}>
        <section>
          <div className="adm-sec-head">
            <h2>회차별 판매 현황</h2>
            <Link className="adm-link" href="/admin/shows">회차 관리</Link>
          </div>
          {dir.status === "error" && !dir.data ? (
            <ErrorState error={dir.error} onRetry={dir.reload} title="회차 현황을 불러오지 못했습니다" />
          ) : !dir.data ? (
            <LoadingRows rows={6} cols={4} />
          ) : (
            <SessionSalesTable rows={sessions.map((s) => ({ id: s.id, startsAt: s.startsAt, sold: s.seats.sold, open: s.seats.total - s.seats.blocked, available: s.seats.available, held: s.seats.held }))} />
          )}
        </section>
        {!manualTransfer&&<section>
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
        </section>}
      </div>
    </>
  );
}
