"use client";

import { useEffect, useRef } from "react";
import { formatWon } from "@/components/booking/format";
import type { SeatView } from "@/server/seats/seat-types";
import { SEAT_STATE_LABEL } from "./seat-map";
import { layoutFor, type BoundCell } from "./venue/venue-layout";

/**
 * 실제 공연장 배치도(루미나아트홀, 워크북 final_250407 기본 시트 좌표) — 렌더링 전용.
 * - 위치는 번들 배치도(물리 배치), 상태·가격·선택 가능 여부는 서버 좌석 값만 쓴다. 시트의 흰색/회색은 쓰지 않는다.
 * - 좌석마다 HTML 버튼(키보드·화면 낭독기). 서버 좌석이 없는 위치는 선택할 수 없는 자리로만 그린다.
 * - 배치도는 위치 안내용이며 실제 거리·비율과 다를 수 있다(출입구 표시는 대략적 위치).
 */

const SEAT =
  "relative grid place-items-center rounded-[0.3125rem] border text-[0.625rem] leading-none tabular-nums transition-colors md:text-[0.6875rem] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-char";
const AVAILABLE = "border-char-3/55 bg-paper text-char-2 hover:border-char hover:text-char";
const SELECTED = "border-char bg-char font-bold text-white";
const UNAVAILABLE = "cursor-not-allowed border-transparent bg-[#e9e9ec] text-transparent";
const ABSENT = "border-dashed border-rule bg-transparent";

type Props = {
  version: string;
  cells: BoundCell[];
  selectedIds: ReadonlySet<string>;
  failedIds: ReadonlySet<string>;
  onToggle: (seat: SeatView) => void;
  disabled?: boolean;
};

export function VenueSeatMap({ version, cells, selectedIds, failedIds, onToggle, disabled }: Props) {
  const layout = layoutFor(version)!;
  const scroller = useRef<HTMLDivElement>(null);
  const [c0, c1] = layout.cols;
  const [r0, r1] = layout.rows;
  const colCount = c1 - c0 + 1;
  const rowCount = r1 - r0 + 1;

  useEffect(() => {
    const el = scroller.current;
    if (el && el.scrollWidth > el.clientWidth) el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
  }, []);

  // 열 표시: 각 열의 맨 왼쪽·오른쪽 좌석 바깥 칸
  const rowEnds = new Map<string, { row: number; min: number; max: number }>();
  for (const c of cells) {
    const e = rowEnds.get(c.row);
    rowEnds.set(c.row, e ? { row: c.gridRow, min: Math.min(e.min, c.col), max: Math.max(e.max, c.col) } : { row: c.gridRow, min: c.col, max: c.col });
  }

  return (
    <div ref={scroller} className="-mx-5 overflow-x-auto px-5 pb-2 sm:mx-0 sm:px-0" data-seat-scroll data-layout-version={version}>
      <div className="mx-auto flex w-max min-w-full flex-col items-center gap-6">
        <div className="flex w-full max-w-[30rem] flex-col items-center gap-1.5">
          <div className="h-1.5 w-full rounded-full bg-char/80" aria-hidden />
          <p className="text-[0.6875rem] font-semibold tracking-[0.4em] text-char-3">STAGE</p>
        </div>
        <div
          role="group"
          aria-label={`${layout.name} 좌석 배치도`}
          className="grid gap-[0.1875rem] [--seat:1.625rem] md:gap-1 md:[--seat:1.875rem]"
          style={{ gridTemplateColumns: `repeat(${colCount}, var(--seat))`, gridTemplateRows: `repeat(${rowCount}, var(--seat))` }}
          data-venue-grid
        >
          {[...rowEnds].map(([row, e]) => (
            <RowLabel key={`l-${row}`} label={row} col={e.min - 1 - c0 + 1} gridRow={e.row - r0 + 1} />
          ))}
          {[...rowEnds].map(([row, e]) => (
            <RowLabel key={`r-${row}`} label={row} col={e.max + 1 - c0 + 1} gridRow={e.row - r0 + 1} />
          ))}
          {layout.marks.map((m, i) => (
            <span
              key={i}
              aria-hidden
              className="self-center whitespace-nowrap text-[0.625rem] text-char-3"
              style={{ gridColumn: `${m.col - c0 + 1} / span ${m.span ?? 1}`, gridRow: m.gridRow - r0 + 1 }}
            >
              {m.label}
            </span>
          ))}
          {cells.map((c) => {
            const pos = { gridColumn: c.col - c0 + 1, gridRow: c.gridRow - r0 + 1 };
            const s = c.seat;
            if (!s) {
              return <span key={c.key} aria-hidden data-seat={c.key} data-state="ABSENT" className={SEAT + " " + ABSENT} style={pos} />;
            }
            const selected = selectedIds.has(s.sessionSeatId);
            const available = s.state === "AVAILABLE";
            const selectable = available && !disabled;
            return (
              <button
                key={c.key}
                type="button"
                data-seat={c.key}
                data-state={s.state}
                aria-pressed={available ? selected : undefined}
                aria-disabled={!selectable}
                aria-label={`${s.label}, ${formatWon(s.price)}, ${selected ? "선택한 좌석" : SEAT_STATE_LABEL[s.state]}`}
                onClick={() => selectable && onToggle(s)}
                style={pos}
                className={
                  SEAT +
                  " " +
                  (selected ? SELECTED : available ? AVAILABLE : UNAVAILABLE) +
                  (available && !selectable ? " cursor-not-allowed" : "") +
                  (failedIds.has(s.sessionSeatId) ? " ring-2 ring-char ring-offset-2 ring-offset-paper" : "")
                }
              >
                {c.number}
              </button>
            );
          })}
        </div>
        <p className="text-[0.6875rem] text-char-3">배치도는 좌석 위치 안내용이며 실제 거리·비율과 다를 수 있습니다.</p>
      </div>
    </div>
  );
}

function RowLabel({ label, col, gridRow }: { label: string; col: number; gridRow: number }) {
  return (
    <span aria-hidden className="grid place-items-center text-[0.6875rem] font-medium text-char-3" style={{ gridColumn: col, gridRow }}>
      {label}
    </span>
  );
}
