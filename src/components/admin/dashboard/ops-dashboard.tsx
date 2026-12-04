"use client";

import { useOps } from "../api/context";
import type { HealthState, OpsSummary } from "../api/ops";
import { formatDateTime, formatSessionShort, formatWon, formatWonCompact, percent } from "../model/format";
import { useAdminSession } from "../shell/session";
import { useAsync } from "../ui/hooks";
import Link from "../ui/link";
import { ErrorState, LoadingRows, PageHeader } from "../ui/primitives";

export const HEALTH_LABEL: Record<HealthState, { label: string; tone: "green" | "amber" | "red" | "gray" }> = {
  OK: { label: "정상", tone: "green" },
  WARN: { label: "확인 필요", tone: "amber" },
  DOWN: { label: "장애", tone: "red" },
  UNKNOWN: { label: "확인 불가", tone: "gray" },
};

const n = (v: number) => v.toLocaleString("ko-KR");

function Trend({ data }: { data: OpsSummary["trend"] }) {
  const max = Math.max(1, ...data.map((d) => d.tickets));
  const total = data.reduce((a, d) => a + d.tickets, 0);
  return (
    <figure className="adm-trend" aria-label={`최근 10일 판매 티켓 ${total}매`}>
      <div className="adm-trend-bars">
        {data.map((d) => (
          <div key={d.date} className="adm-trend-col" title={`${d.date} · ${d.tickets}매`}>
            <span className="adm-trend-val">{d.tickets || ""}</span>
            <span className="adm-trend-bar" style={{ height: `${Math.max(2, (d.tickets / max) * 100)}%` }} />
            <span className="adm-trend-day">{d.date.slice(8)}일</span>
          </div>
        ))}
      </div>
      <figcaption className="muted">최근 10일 결제 완료 티켓 수(KST) · 합계 {n(total)}매</figcaption>
    </figure>
  );
}

/**
 * 운영 현황(목표 화면 — 데모 데이터). 숫자의 정의:
 * - 판매 티켓: 판매 완료 좌석 수. 예매율 = 판매 티켓 ÷ 판매 개방 좌석(판매+결제 중+판매 가능, 개방한 예비 사석 포함).
 * - 티켓 판매액: 유효 티켓 가격 합. 결제 승인 합계(중복 결제 포함)·환불 완료와 구분한다. 정산 금액이 아니다.
 */
export function OpsDashboard() {
  const ops = useOps()!;
  const { me } = useAdminSession();
  const r = useAsync(() => ops.summary(), []);
  const d = r.data;

  return (
    <>
      <PageHeader
        title="운영 현황"
        description={`${me.name}님, 판매 현황과 지금 처리할 일입니다.${d ? ` 기준 ${formatDateTime(d.asOf)}` : ""}`}
        actions={
          <button type="button" className="adm-btn" onClick={r.reload} disabled={r.status === "loading"}>
            {r.status === "loading" ? "갱신 중…" : "새로고침"}
          </button>
        }
      />
      {r.status === "error" && !d ? (
        <ErrorState error={r.error} onRetry={r.reload} title="운영 현황을 불러오지 못했습니다" />
      ) : !d ? (
        <LoadingRows rows={6} cols={5} />
      ) : (
        <>
          <div className="adm-showbar">
            <b>{d.show.title}</b>
            <span className="muted">
              {d.show.venue} · {formatSessionShort(d.show.firstStartsAt)} ~ {formatSessionShort(d.show.lastStartsAt)} · {d.sessions.length}회차
            </span>
            <span className="adm-badge" data-tone="green">
              판매 중
            </span>
          </div>

          <div className="adm-kpi-grid">
            <div className="adm-kpi">
              <div className="adm-kpi-label">판매 티켓</div>
              <div className="adm-kpi-value">
                {n(d.soldTickets)}
                <small>매</small>
              </div>
              <div className="adm-kpi-sub">판매 개방 {n(d.openSeats)}석 중</div>
            </div>
            <div className="adm-kpi">
              <div className="adm-kpi-label">예매율</div>
              <div className="adm-kpi-value">
                {percent(d.soldTickets, d.openSeats) ?? "—"}
                <small>%</small>
              </div>
              <div className="adm-kpi-sub">판매 티켓 ÷ 판매 개방 좌석(개방한 예비 사석 포함)</div>
            </div>
            <div className="adm-kpi">
              <div className="adm-kpi-label">티켓 판매액</div>
              <div className="adm-kpi-value" title={formatWon(d.ticketSales)}>
                {formatWonCompact(d.ticketSales)}
              </div>
              <div className="adm-kpi-sub">유효 티켓 가격 합 · 정산 금액 아님</div>
            </div>
            <div className="adm-kpi">
              <div className="adm-kpi-label">환불 완료</div>
              <div className="adm-kpi-value" title={formatWon(d.refundedTotal)}>
                {formatWonCompact(d.refundedTotal)}
              </div>
              <div className="adm-kpi-sub">
                결제 승인 합계 {formatWonCompact(d.approvedTotal)}
                {d.excessOutstanding !== "0" ? ` · 반환 대기 중복 결제 ${formatWonCompact(d.excessOutstanding)}` : ""}
              </div>
            </div>
          </div>

          {d.urgent.length > 0 && (
            <section className="adm-urgent" aria-label="긴급">
              {d.urgent.map((u) => (
                <Link key={u.href} href={u.href} className="adm-urgent-item">
                  <span className="adm-badge" data-tone="red">
                    긴급
                  </span>
                  <b>{u.title}</b>
                  <span className="muted">{u.detail}</span>
                  <span aria-hidden="true">→</span>
                </Link>
              ))}
            </section>
          )}

          <div className="adm-dash-cols">
            <section className="adm-panel">
              <div className="adm-panel-head">
                <h2>처리할 일</h2>
                <span className="adm-spacer" />
                <span className="muted" style={{ fontSize: 12 }}>
                  한 건은 한 곳에만 셉니다
                </span>
              </div>
              <ul className="adm-queues">
                {d.tasks.map((t) => (
                  <li key={t.key}>
                    <Link className="adm-queue" href={t.href} data-zero={t.count === 0 ? "true" : undefined}>
                      <span className="adm-queue-dot" data-tone={t.count === 0 ? "gray" : t.tone} aria-hidden="true" />
                      <span className="adm-queue-text">
                        <b>{t.label}</b>
                        <small>{t.hint}</small>
                      </span>
                      <span className="adm-queue-count">{n(t.count)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
            <section className="adm-panel">
              <div className="adm-panel-head">
                <h2>판매 추이</h2>
              </div>
              <div className="adm-panel-body">
                <Trend data={d.trend} />
              </div>
            </section>
          </div>

          <div className="adm-section-title">
            <h2>회차별 판매</h2>
            <span className="adm-spacer" />
            <Link className="adm-link" href="/admin/seats" style={{ fontSize: 12.5 }}>
              좌석 관리로
            </Link>
          </div>
          <div className="adm-table-wrap">
            <table className="adm-table adm-table-cards">
              <thead>
                <tr>
                  <th>회차</th>
                  <th className="num">판매</th>
                  <th className="num">결제 중</th>
                  <th className="num">잔여</th>
                  <th className="num">예비 사석</th>
                  <th className="num">차단</th>
                  <th className="num">예매율</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {d.sessions.map((s, i) => {
                  const rate = percent(s.sold, s.openSeats);
                  return (
                    <tr key={s.sessionId}>
                      <td className="adm-card-title">
                        <b>
                          {i + 1}회 · {formatSessionShort(s.startsAt)}
                        </b>{" "}
                        {s.salesStatus === "SOLD_OUT" ? (
                          <span className="adm-badge" data-tone="gray">
                            매진
                          </span>
                        ) : s.available <= 10 ? (
                          <span className="adm-badge" data-tone="red">
                            매진 임박
                          </span>
                        ) : null}
                      </td>
                      <td className="num" data-label="판매">
                        {s.sold}
                      </td>
                      <td className="num" data-label="결제 중">
                        {s.held}
                      </td>
                      <td className="num" data-label="잔여">
                        {s.available}
                      </td>
                      <td className="num" data-label="예비 사석" title={`미개방 ${s.reserveClosed} · 개방 ${s.reserveOpened}`}>
                        {s.reserveClosed}
                        {s.reserveOpened > 0 && <small className="muted"> (+{s.reserveOpened} 개방)</small>}
                      </td>
                      <td className="num" data-label="차단">
                        {s.blocked}
                      </td>
                      <td className="num" data-label="예매율">
                        {rate === null ? "—" : `${rate}%`}
                      </td>
                      <td data-label="">
                        <Link className="adm-btn adm-btn-sm" href={`/admin/seats?session=${s.sessionId}`}>
                          좌석
                        </Link>{" "}
                        <Link className="adm-btn adm-btn-sm adm-btn-ghost" href={`/admin/orders?sessionId=${s.sessionId}`}>
                          예매
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="adm-dash-cols" style={{ marginTop: 20 }}>
            <section className="adm-panel">
              <div className="adm-panel-head">
                <h2>최근 예매</h2>
                <span className="adm-spacer" />
                <Link className="adm-link" href="/admin/orders" style={{ fontSize: 12.5 }}>
                  예매 관리
                </Link>
              </div>
              <ul className="adm-queues">
                {d.recent.map((o) => (
                  <li key={o.id}>
                    <Link className="adm-queue" href={`/admin/orders/${o.id}`}>
                      <span className="adm-queue-text">
                        <b>
                          {o.name} · {o.seats}매
                        </b>
                        <small>
                          {o.orderNumber} · {formatDateTime(o.at)}
                        </small>
                      </span>
                      <span className="adm-queue-count">{formatWon(o.amount)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
            <section className="adm-panel">
              <div className="adm-panel-head">
                <h2>서비스 상태</h2>
                <span className="adm-spacer" />
                <Link className="adm-link" href="/admin/system" style={{ fontSize: 12.5 }}>
                  자세히
                </Link>
              </div>
              <ul className="adm-queues">
                {d.services.map((s) => (
                  <li key={s.key}>
                    <div className="adm-queue">
                      <span className="adm-queue-dot" data-tone={HEALTH_LABEL[s.state].tone} aria-hidden="true" />
                      <span className="adm-queue-text">
                        <b>{s.label}</b>
                        <small>{s.detail}</small>
                      </span>
                      <span className="adm-badge" data-tone={HEALTH_LABEL[s.state].tone}>
                        {HEALTH_LABEL[s.state].label}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          </div>
          <p className="muted" style={{ fontSize: 12, marginTop: 12 }}>
            데모 데이터입니다. 실제 운영 콘솔에서는 집계 API(BE-08·28)가 연결되기 전까지 금액 합계를 만들지 않습니다.
          </p>
        </>
      )}
    </>
  );
}
