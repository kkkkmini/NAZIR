"use client";

import { useAdminApi, useAdminEnv } from "../api/context";
import { PAGE_SIZE_MAX } from "../api/endpoints";
import type { Page } from "../api/types";
import { boundedCount, formatDateTime, formatWon, formatWonCompact, percent } from "../model/format";
import { CASE_SEVERITY, CASE_TYPE } from "../model/labels";
import { useAdminSession } from "../shell/session";
import { useAsync } from "../ui/hooks";
import Link from "../ui/link";
import { Callout, ErrorState, freshLabel, LoadingRows, PageHeader, StaleNotice, StatusBadge } from "../ui/primitives";
import { useSessionDirectory } from "../ui/sessions";
import { SessionMeter, sessionHot, SOLDOUT_SOON_NOTE } from "../shows/session-stats";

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
  const value = r.status === "error" ? "확인 불가" : r.data ? boundedCount({ items: r.data.items, hasMore: "hasMore" in r.data ? !!r.data.hasMore : false }) : "…";
  const zero = r.data && r.data.items.length === 0;
  return (
    <li>
      <Link className="adm-queue" href={q.href} data-zero={zero ? "true" : undefined}>
        <span className="adm-queue-dot" data-tone={zero ? "gray" : q.tone} aria-hidden="true" />
        <span className="adm-queue-text">
          <b>{q.label}</b>
          <small>{r.status === "error" ? "권한 또는 연결을 확인하세요" : q.note}</small>
        </span>
        <span className="adm-queue-count">{value}</span>
      </Link>
    </li>
  );
}

/**
 * 운영 현황. 제작진이 먼저 볼 정보(판매량·예매율·회차별 잔여·매진 임박) → 처리할 업무 → 긴급 사안 순.
 * - 좌석 수·예매율: 공개 카탈로그가 회차별로 계산한 정확한 좌석 수의 합(목록 일부로 추정하지 않음).
 * - 매출·환불 금액: 실제 집계 API가 없어(BE-08) 실서버 화면에서는 '미연결'로 두고 값을 만들지 않는다. 데모만 합성 데이터로 계산.
 */
export function Dashboard() {
  const { me, can } = useAdminSession();
  const env = useAdminEnv();
  const api = useAdminApi();
  const dir = useSessionDirectory();
  const insights = useAsync(() => (env.insights ? env.insights() : Promise.resolve(null)), [env.mode]);
  const critical = useAsync(() => api.reviewCases({ status: "OPEN", severity: "CRITICAL", limit: 10 }), []);

  const queues: Queue[] = [
    { key: "cases-open", label: "미처리 확인 필요 사안", note: "자동 처리할 수 없어 사람이 확인해야 합니다", href: "/admin/review-cases?status=OPEN", load: () => api.reviewCases({ status: "OPEN", limit: PAGE_SIZE_MAX }), tone: "red" },
    { key: "refund-requested", label: "환불 요청 처리 대기", note: "접수 확인 · 승인 · PG 취소 실행 기록", href: "/admin/refunds?status=REQUESTED", load: () => api.refunds({ status: "REQUESTED", limit: PAGE_SIZE_MAX }), tone: "amber" },
    { key: "refund-verifying", label: "환불 검증 중", note: "PG 결과 검증이 끝나야 완료됩니다", href: "/admin/refunds?status=VERIFYING", load: () => api.refunds({ status: "VERIFYING", limit: PAGE_SIZE_MAX }), tone: "amber" },
    { key: "pay-unknown", label: "결제 결과 미확인", note: "자동 재조회 대상 — 오래가면 사안이 열립니다", href: "/admin/payments?status=UNKNOWN", load: () => api.payments({ status: "UNKNOWN", limit: PAGE_SIZE_MAX }), tone: "amber" },
    { key: "orders-review", label: "확인 필요 주문", note: "결제 예외로 판매가 보류된 주문", href: "/admin/orders?status=REVIEW_REQUIRED", load: () => api.orders({ status: "REVIEW_REQUIRED", limit: PAGE_SIZE_MAX }), tone: "red" },
    {
      key: "outbox-dead",
      label: "Sheets 전송 실패",
      note: "재전송 검토(예매에는 영향 없음)",
      href: "/admin/sheets",
      load: () => api.deadOutbox(PAGE_SIZE_MAX).then((r) => ({ items: r.items, hasMore: r.items.length >= PAGE_SIZE_MAX })),
      show: can("OUTBOX_RETRY"),
      tone: "blue",
    },
  ];

  const sessions = dir.sessions;
  const total = sessions.reduce(
    (a, s) => ({ sold: a.sold + s.seats.sold, held: a.held + s.seats.held, available: a.available + s.seats.available, blocked: a.blocked + s.seats.blocked, total: a.total + s.seats.total }),
    { sold: 0, held: 0, available: 0, blocked: 0, total: 0 },
  );
  const sellable = total.total - total.blocked;
  const rate = percent(total.sold, sellable);
  const hot = sessions.filter(sessionHot);
  const ins = insights.data;
  const reload = () => {
    dir.reload();
    insights.reload();
    critical.reload();
  };

  return (
    <>
      <PageHeader
        title="운영 현황"
        description={`${me.name}님, 오늘의 판매와 처리할 업무입니다. ${dir.updatedAt ? `${freshLabel(dir.updatedAt)} · ` : ""}새로고침하면 서버 값으로 갱신됩니다.`}
        actions={
          <button type="button" className="adm-btn" onClick={reload} disabled={dir.status === "loading"}>
            {dir.status === "loading" ? "갱신 중…" : "새로고침"}
          </button>
        }
      />
      <StaleNotice state={dir} onRetry={dir.reload} what="판매 현황" />

      <div className="adm-kpi-grid">
        <div className="adm-kpi">
          <div className="adm-kpi-label">판매된 티켓</div>
          <div className="adm-kpi-value">
            {dir.data ? total.sold.toLocaleString("ko-KR") : "…"}
            <small>매</small>
          </div>
          <div className="adm-kpi-sub">{dir.data ? `판매 대상 ${sellable.toLocaleString("ko-KR")}석 · 결제 진행 중 ${total.held}석` : "회차별 좌석 집계 중"}</div>
        </div>
        <div className="adm-kpi">
          <div className="adm-kpi-label">예매율</div>
          <div className="adm-kpi-value">
            {rate === null ? "—" : rate.toLocaleString("ko-KR")}
            <small>%</small>
          </div>
          <div className="adm-kpi-sub">판매 완료 ÷ 판매 대상(차단·사석 제외) · {sessions.length}회차 합계</div>
        </div>
        {ins ? (
          <>
            <div className="adm-kpi">
              <div className="adm-kpi-label">결제 승인 금액</div>
              <div className="adm-kpi-value" title={formatWon(ins.grossAmount)}>
                {formatWonCompact(ins.grossAmount)}
              </div>
              <div className="adm-kpi-sub">결제 완료 {ins.paidOrders.toLocaleString("ko-KR")}건 · 순매출 {formatWonCompact(ins.netAmount)}</div>
            </div>
            <div className="adm-kpi">
              <div className="adm-kpi-label">환불 완료 금액</div>
              <div className="adm-kpi-value" title={formatWon(ins.refundedAmount)}>
                {formatWonCompact(ins.refundedAmount)}
              </div>
              <div className="adm-kpi-sub">진행 중 환불은 제외 · 데모 집계</div>
            </div>
          </>
        ) : (
          <>
            <div className="adm-kpi" data-off="true">
              <div className="adm-kpi-label">매출</div>
              <div className="adm-kpi-value">집계 미연결</div>
              <div className="adm-kpi-sub">매출 집계 API 준비 전(BE-08) — 목록 일부로 계산하지 않습니다</div>
            </div>
            <div className="adm-kpi" data-off="true">
              <div className="adm-kpi-label">환불 금액</div>
              <div className="adm-kpi-value">집계 미연결</div>
              <div className="adm-kpi-sub">건별 금액은 환불 관리에서 확인</div>
            </div>
          </>
        )}
      </div>

      <div className="adm-section-title">
        <h2>회차별 판매 현황</h2>
        <small>{hot.length > 0 ? `매진 임박 ${hot.length}회차` : "매진 임박 회차 없음"}</small>
        <span className="adm-spacer" />
        <Link className="adm-link" href="/admin/shows" style={{ fontSize: 12.5 }}>
          공연·회차 전체 보기
        </Link>
      </div>
      {dir.status === "error" && !dir.data ? (
        <div className="adm-table-wrap">
          <ErrorState error={dir.error} onRetry={dir.reload} title="회차 현황을 불러오지 못했습니다" />
        </div>
      ) : !dir.data ? (
        <LoadingRows rows={6} cols={5} />
      ) : (
        <div className="adm-table-wrap">
          <table className="adm-table adm-table-cards">
            <thead>
              <tr>
                <th>회차</th>
                <th style={{ width: "36%" }}>판매 진행</th>
                <th className="num">판매</th>
                <th className="num">잔여</th>
                <th className="num">예매율</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {sessions.map((s) => {
                const r = percent(s.seats.sold, s.seats.total - s.seats.blocked);
                return (
                  <tr key={s.id}>
                    <td className="adm-card-title">
                      <span style={{ fontWeight: 600 }}>
                        {s.index}회 · {s.short}
                      </span>{" "}
                      {sessionHot(s) && <span className="adm-badge" data-tone="red">매진 임박</span>}
                    </td>
                    <td data-label="진행">
                      <SessionMeter s={s} compact />
                    </td>
                    <td className="num" data-label="판매">
                      {s.seats.sold}
                    </td>
                    <td className="num" data-label="잔여" style={s.seats.available <= 10 ? { color: "var(--adm-red-fg)", fontWeight: 700 } : undefined}>
                      {s.seats.available}석
                    </td>
                    <td className="num" data-label="예매율">
                      {r === null ? "—" : `${r}%`}
                    </td>
                    <td data-label="">
                      <Link className="adm-btn adm-btn-sm" href={`/admin/seats?session=${s.id}`}>
                        좌석
                      </Link>{" "}
                      <Link className="adm-btn adm-btn-sm adm-btn-ghost" href={`/admin/orders?sessionId=${s.id}`}>
                        주문
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted" style={{ fontSize: 12, margin: "8px 0 20px" }}>
        {SOLDOUT_SOON_NOTE}
      </p>

      <div className="adm-dash-cols">
        <section className="adm-panel">
          <div className="adm-panel-head">
            <h2>처리할 업무</h2>
            <span className="adm-spacer" />
            <span className="muted" style={{ fontSize: 12 }}>
              최대 100건까지 정확히 셉니다
            </span>
          </div>
          <ul className="adm-queues">
            {queues
              .filter((q) => q.show !== false)
              .map((q) => (
                <QueueRow key={q.key} q={q} />
              ))}
          </ul>
        </section>
        <section className="adm-panel">
          <div className="adm-panel-head">
            <h2>긴급 확인 필요 사안</h2>
            <span className="adm-spacer" />
            <Link className="adm-link" href="/admin/review-cases?severity=CRITICAL" style={{ fontSize: 12.5 }}>
              전체 보기
            </Link>
          </div>
          {critical.status === "error" ? (
            <ErrorState error={critical.error} onRetry={critical.reload} />
          ) : !critical.data ? (
            <LoadingRows rows={3} cols={3} />
          ) : critical.data.items.length === 0 ? (
            <div className="adm-panel-body muted">긴급 미처리 사안이 없습니다.</div>
          ) : (
            <ul className="adm-queues">
              {critical.data.items.map((c) => (
                <li key={c.id}>
                  <Link className="adm-queue" href={`/admin/review-cases/${c.id}`}>
                    <span className="adm-queue-dot" data-tone="red" aria-hidden="true" />
                    <span className="adm-queue-text">
                      <b>{CASE_TYPE[c.caseType] ?? c.caseType}</b>
                      <small>발생 {formatDateTime(c.createdAt)}</small>
                    </span>
                    <StatusBadge map={CASE_SEVERITY} value={c.severity} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      {env.mode === "live" && (
        <Callout tone="blue">매출·환불 금액 합계는 전용 집계 API가 준비되면 표시합니다. 판매 좌석 수와 예매율은 서버가 회차별로 계산한 정확한 좌석 수입니다.</Callout>
      )}
    </>
  );
}
