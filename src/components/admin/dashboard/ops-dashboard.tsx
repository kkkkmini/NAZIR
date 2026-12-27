"use client";

import { useState } from "react";
import { useOps } from "../api/context";
import type { HealthState, OpsSummary } from "../api/ops";
import { formatSessionShort } from "../model/format";
import { useAsync } from "../ui/hooks";
import { ErrorState, LoadingRows, PageHeader } from "../ui/primitives";
import { SessionSalesTable, TaskList, wonFull, type TaskRow } from "./parts";

export const HEALTH_LABEL: Record<HealthState, { label: string; tone: "green" | "amber" | "red" | "gray" }> = {
  OK: { label: "정상", tone: "green" },
  WARN: { label: "확인 필요", tone: "amber" },
  DOWN: { label: "장애", tone: "red" },
  UNKNOWN: { label: "확인 불가", tone: "gray" },
};

const n = (v: number) => v.toLocaleString("ko-KR");
const PERIODS = [7, 14] as const;
/** 티켓 판매액 추이는 판매량 기간 선택과 무관하게 최근 14일 고정(R37). */
const SALES_DAYS = 14;

/* ───────── 그래프(장식 없는 SVG) ───────── */
function Bars({ data }: { data: OpsSummary["trend"] }) {
  const max = Math.max(1, ...data.map((d) => d.tickets));
  const w = 100 / data.length;
  return (
    <div className="adm-spark-bars" role="img" aria-label={data.map((d) => `${d.date.slice(5)} ${d.tickets}매`).join(", ")}>
      {data.map((d, i) => (
        <div key={d.date} className="adm-spark-col" style={{ width: `${w}%` }} data-today={i === data.length - 1 || undefined} title={`${d.date} · ${d.tickets}매`}>
          {/* Reserve label space outside the plot so flexbox cannot compress tall bars. */}
          <span style={{ display: "flex", alignItems: "flex-end", justifyContent: "center", width: "100%", flex: "1 1 0", minHeight: 0, marginTop: 18 }}>
            <span className="adm-spark-bar" style={{ height: `${(d.tickets / max) * 100}%`, position: "relative" }}>
              <span className="adm-spark-num" style={{ position: "absolute", bottom: "calc(100% + 4px)", left: "50%", transform: "translateX(-50%)", lineHeight: "14px" }}>{d.tickets}</span>
            </span>
          </span>
          <span className="adm-spark-day" style={{ lineHeight: "14px", flexShrink: 0 }}>{i === data.length - 1 ? "오늘" : `${Number(d.date.slice(8))}일`}</span>
        </div>
      ))}
    </div>
  );
}

function Donut({ sold, open }: { sold: number; open: number }) {
  const r = 42;
  const c = 2 * Math.PI * r;
  const p = open > 0 ? sold / open : 0;
  return (
    <svg className="adm-donut" viewBox="0 0 100 100" role="img" aria-label={`판매 ${sold}석, 판매 개방 ${open}석`}>
      <circle cx="50" cy="50" r={r} fill="none" stroke="#ececef" strokeWidth="10" />
      <circle cx="50" cy="50" r={r} fill="none" stroke="#1d1d1f" strokeWidth="10" strokeDasharray={`${c * p} ${c}`} transform="rotate(-90 50 50)" strokeLinecap="butt" />
    </svg>
  );
}

function Line({ data }: { data: OpsSummary["trend"] }) {
  const vals = data.map((d) => Number(d.cumulative));
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const span = hi - lo || 1;
  const pts = vals.map((v, i) => [(i / Math.max(1, vals.length - 1)) * 100, 34 - ((v - lo) / span) * 30]);
  const d = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(2)},${y.toFixed(2)}`).join(" ");
  const [lx, ly] = pts[pts.length - 1];
  return (
    <svg className="adm-line" viewBox="0 0 100 38" preserveAspectRatio="none" role="img" aria-label={`판매액 추이: ${wonFull(data[0].cumulative)}에서 ${wonFull(data[data.length - 1].cumulative)}`}>
      <path d={`${d} L100,38 L0,38 Z`} fill="#f4f4f5" />
      <path d={d} fill="none" stroke="#1d1d1f" strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
      <circle cx={lx} cy={ly} r="1.6" fill="#1d1d1f" />
    </svg>
  );
}

export function SalesMetrics({ data: d }: { data: Pick<OpsSummary, "trend" | "todaySales" | "ticketSales" | "soldTickets" | "openSeats"> }) {
  const [period, setPeriod] = useState<(typeof PERIODS)[number]>(7);
  const trend = d.trend.slice(-period);
  const salesTrend = d.trend.slice(-SALES_DAYS);
  const today = Number(d.todaySales);
  const rate = d.openSeats > 0 ? Math.round((d.soldTickets / d.openSeats) * 1000) / 10 : null;
  return (
    <div className="adm-metrics">
      <section className="adm-metric" aria-labelledby="m-sold">
        <div className="adm-metric-head">
          <h3 id="m-sold">판매량</h3>
          <div className="adm-seg" role="group" aria-label="그래프 기간">
            {PERIODS.map((p) => (
              <button key={p} type="button" aria-pressed={period === p} onClick={() => setPeriod(p)}>
                {p}일
              </button>
            ))}
          </div>
        </div>
        <div className="adm-metric-value">
          {n(d.soldTickets)}
          <small>매</small>
        </div>
        <p className="adm-metric-sub">누적 판매 · 최근 {period}일 {n(trend.reduce((a, x) => a + x.tickets, 0))}매</p>
        <Bars data={trend} />
      </section>

      <section className="adm-metric" aria-labelledby="m-rate">
        <div className="adm-metric-head">
          <h3 id="m-rate">예매율</h3>
        </div>
        <div className="adm-donut-wrap">
          <Donut sold={d.soldTickets} open={d.openSeats} />
          <div className="adm-donut-center">
            <b>{rate === null ? "—" : rate.toLocaleString("ko-KR")}%</b>
          </div>
        </div>
        <p className="adm-metric-sub" style={{ textAlign: "center" }}>
          판매 {n(d.soldTickets)} / 판매 개방 {n(d.openSeats)}석
        </p>
      </section>

      <section className="adm-metric" aria-labelledby="m-sales">
        <div className="adm-metric-head">
          <h3 id="m-sales">티켓 판매액</h3>
        </div>
        <div className="adm-metric-value adm-metric-won">{wonFull(d.ticketSales)}</div>
        <p className="adm-metric-sub">
          오늘 {today >= 0 ? "+" : "−"}
          {wonFull(String(Math.abs(today)))}
        </p>
        <Line data={salesTrend} />
        <p className="adm-metric-foot">최근 14일 누적 추이 · 유효 티켓 기준(실제 결제 금액 합계·정산액과 다름)</p>
      </section>
    </div>
  );
}

/**
 * 대시보드(목표 화면 — 데모 데이터). 핵심 판매 지표 → 회차별 판매 → 처리 필요 업무.
 * - 판매량: 누적 판매 완료 티켓(기간과 무관). 막대는 선택 기간의 일별 판매(결제 완료) 티켓.
 * - 예매율: 판매 티켓 ÷ 판매 개방 좌석(개방한 예비 사석 포함).
 * - 티켓 판매액: 유효 티켓 가격 합. 선은 일별 끝 시점 판매액(환불로 줄어든 날은 내려간다). 결제 승인 합계·정산액이 아니다.
 */
export function OpsDashboard() {
  const ops = useOps()!;
  const r = useAsync(() => ops.summary(), []);
  const d = r.data;

  if (r.status === "error" && !d) return <ErrorState error={r.error} onRetry={r.reload} title="대시보드를 불러오지 못했습니다" />;
  if (!d) return <LoadingRows rows={6} cols={4} />;
  const tasks: TaskRow[] = [
    ...d.urgent.map((u) => ({ key: u.href, label: u.title, hint: u.detail, count: null, tone: "red" as const, href: u.href })),
    ...d.tasks.filter((t) => t.count > 0).map((t) => ({ key: t.key, label: t.label, hint: null, count: t.count, tone: t.tone === "red" ? ("red" as const) : ("gray" as const), href: t.href })),
  ];

  return (
    <>
      <PageHeader title="대시보드" />
      <div className="adm-show-line">
        <h2>{d.show.title}</h2>
        <span>
          {formatSessionShort(d.show.firstStartsAt)} – {formatSessionShort(d.show.lastStartsAt)} · {d.show.venue}
        </span>
        <span className="adm-dot-label" data-tone="green">
          판매 중
        </span>
      </div>

      <SalesMetrics data={d} />

      <div className="adm-dash-split">
        <section aria-labelledby="h-sessions">
          <div className="adm-sec-head">
            <h2 id="h-sessions">회차별 판매 현황</h2>
          </div>
          <SessionSalesTable
            rows={d.sessions.map((s) => ({ id: s.sessionId, startsAt: s.startsAt, sold: s.sold, open: s.openSeats, available: s.available, held: s.held }))}
          />
        </section>
        <section aria-labelledby="h-tasks">
          <div className="adm-sec-head">
            <h2 id="h-tasks">처리 필요 업무</h2>
          </div>
          <TaskList tasks={tasks} />
        </section>
      </div>
    </>
  );
}
