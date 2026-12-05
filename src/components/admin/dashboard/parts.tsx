"use client";

import { formatSessionShort } from "../model/format";
import { SOLDOUT_SOON_THRESHOLD } from "../shows/session-stats";
import Link, { useAdminRouter } from "../ui/link";

/** ₩30,400,000 — 축약하지 않는 원화 표기 */
export function wonFull(v: string | number | null | undefined): string {
  if (v === null || v === undefined || v === "") return "—";
  const s = String(v);
  if (!/^-?\d+$/.test(s)) return "—";
  const neg = s.startsWith("-");
  return `${neg ? "−" : ""}₩${BigInt(neg ? s.slice(1) : s).toLocaleString("ko-KR")}`;
}

const KST_DAY = (iso: string) => new Date(new Date(iso).getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
function dayLabel(iso: string) {
  const d = new Date(new Date(iso).getTime() + 9 * 3_600_000);
  return `${String(d.getUTCMonth() + 1).padStart(2, "0")}.${String(d.getUTCDate()).padStart(2, "0")} (${WEEK[d.getUTCDay()]})`;
}
function timeLabel(iso: string) {
  const d = new Date(new Date(iso).getTime() + 9 * 3_600_000);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

export interface SessionRow {
  id: string;
  startsAt: string;
  sold: number;
  /** 판매 개방 좌석(판매+결제 중+판매 가능) */
  open: number;
  /** 지금 예매 가능한 좌석 */
  available: number;
  held: number;
}

/**
 * 회차별 판매 비교표. 같은 날짜 두 회차를 묶고, 행 전체가 그 회차 좌석 관리로 가는 링크다.
 * 잔여석 = 지금 예매 가능한 좌석. 결제 진행 중 좌석 때문에 0석인 경우는 '매진'이 아니라 '결제 진행 중'으로 쓴다.
 * 매진 임박(잔여 ≤ SOLDOUT_SOON_THRESHOLD)은 검토용 데모 기준이며 잔여석 숫자만 강조한다.
 */
export function SessionSalesTable({ rows }: { rows: SessionRow[] }) {
  const router = useAdminRouter();
  const firsts = rows.map((r, i) => i === 0 || KST_DAY(r.startsAt) !== KST_DAY(rows[i - 1].startsAt));
  return (
    <div className="adm-sess">
      <table className="adm-sess-table">
        <thead>
          <tr>
            <th scope="col">공연 일시</th>
            <th scope="col">판매 현황</th>
            <th scope="col" className="num">
              잔여석
            </th>
            <th scope="col" className="num">
              예매율
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const first = firsts[i];
            const pct = r.open > 0 ? (r.sold / r.open) * 100 : 0;
            const soon = r.available > 0 && r.available <= SOLDOUT_SOON_THRESHOLD;
            const href = `/admin/seats?session=${r.id}`;
            return (
              <tr
                key={r.id}
                data-first={first || undefined}
                tabIndex={0}
                aria-label={`${dayLabel(r.startsAt)} ${timeLabel(r.startsAt)} 회차 좌석 관리로 이동`}
                onClick={() => router.push(href)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") router.push(href);
                }}
              >
                <td className="adm-sess-when">
                  <span className="adm-sess-day" aria-hidden={!first || undefined}>
                    {first ? dayLabel(r.startsAt) : ""}
                  </span>
                  <Link href={href} tabIndex={-1} className="adm-sess-time" onClick={(e) => e.stopPropagation()}>
                    {timeLabel(r.startsAt)}
                  </Link>
                </td>
                <td className="adm-sess-bar-cell">
                  <span className="adm-sess-count">
                    {r.sold.toLocaleString("ko-KR")}
                    <span> / {r.open.toLocaleString("ko-KR")}</span>
                  </span>
                  <span className="adm-meter" aria-hidden="true">
                    <span style={{ width: `${Math.min(100, pct)}%` }} />
                  </span>
                </td>
                <td className="num" data-soon={soon || undefined}>
                  {r.available === 0 ? (r.held > 0 ? <span className="adm-sess-hold">0석 · 결제 중 {r.held}</span> : "매진") : `${r.available}석`}
                </td>
                <td className="num">{r.open > 0 ? `${(Math.round(pct * 10) / 10).toFixed(1)}%` : "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="adm-quiet-note">잔여 {SOLDOUT_SOON_THRESHOLD}석 이하 강조(검토용 기준)</p>
    </div>
  );
}

export interface TaskRow {
  key: string;
  label: string;
  hint: string | null;
  /** null이면 건수 없이 항목만(긴급 사안) */
  count: number | null;
  tone: "red" | "gray";
  href: string;
}

/** 처리 필요 업무 — 0건 항목은 그리지 않는다. */
export function TaskList({ tasks, loading }: { tasks: TaskRow[]; loading?: boolean }) {
  if (!loading && tasks.length === 0) return <p className="adm-empty-quiet">지금 처리할 업무가 없습니다.</p>;
  return (
    <ul className="adm-tasks">
      {tasks.map((t) => (
        <li key={t.key}>
          <Link href={t.href} className="adm-task" data-tone={t.tone}>
            <span className="adm-task-text">
              <b>{t.label}</b>
              {t.hint && <small>{t.hint}</small>}
            </span>
            {t.count !== null && <span className="adm-task-count">{t.count.toLocaleString("ko-KR")}</span>}
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </Link>
        </li>
      ))}
    </ul>
  );
}
