"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { formatWon } from "@/components/booking/format";
import type { SeatView } from "@/server/seats/seat-types";
import { SEAT_STATE_LABEL, SeatLegend } from "./seat-map";
import { layoutFor, type BoundCell } from "./venue/venue-layout";

/**
 * 실제 공연장 배치도(루미나아트홀, 워크북 final_250407 기본 시트 좌표) — 렌더링 전용.
 * - 위치는 번들 배치도(물리 배치), 상태·가격·선택 가능 여부는 서버 좌석 값만 쓴다. 시트의 흰색/회색은 쓰지 않는다.
 * - 좌석마다 HTML 버튼(키보드·화면 낭독기). 서버 좌석이 없는 위치는 선택할 수 없는 자리로만 그린다.
 * - 배치도는 위치 안내용이며 실제 거리·비율과 다를 수 있다(출입구 표시는 대략적 위치).
 * - 구현 방식(HTML/CSS Grid, SVG 아님): 좌석 200개가 정수 격자 좌표(워크북 셀)라 격자로 정확히 재현되고, 좌석마다 진짜
 *   <button>이라 키보드·화면 낭독기·터치 대상 크기를 브라우저 기본 동작으로 보장한다. SVG는 확대 시 터치 대상이 함께 작아지고
 *   접근성 역할을 따로 붙여야 한다. 확대·축소는 좌석 크기(--seat) 단계로 하므로 글자·터치 영역이 함께 커진다.
 * - 확대 3단계(전체/기본/크게). "크게"는 좌석 한 칸 40px 이상(모바일 터치 권장 크기). 전체 객석 미니맵에 지금 보이는
 *   영역을 표시하고, 미니맵을 누르면 그 위치로 이동한다.
 * - 서버 좌석이 없는 배치도 위치(예상하지 못한 누락)는 점선 칸 + 경고로, 서버가 판매하지 않는 좌석(사석·제외석, BLOCKED)은
 *   "선택 불가"로 구분한다. 보조석 16석은 배치도에 없다(Track B: 온라인 판매 제외).
 */
const ZOOM = [
  { label: "전체", seat: "1.125rem", gap: "0.125rem" },
  { label: "기본", seat: "1.75rem", gap: "0.1875rem" },
  { label: "크게", seat: "2.5rem", gap: "0.25rem" },
] as const;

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
  const [zoom, setZoom] = useState(1);
  const [view, setView] = useState({ left: 0, width: 1 });
  const missing = cells.filter((c) => !c.seat).length;

  const measure = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    setView(el.scrollWidth <= el.clientWidth ? { left: 0, width: 1 } : { left: el.scrollLeft / el.scrollWidth, width: el.clientWidth / el.scrollWidth });
  }, []);

  // 확대 단계가 바뀌어도 보고 있던 중심을 유지한다(첫 표시는 가운데).
  const center = useRef<number | null>(null);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (el.scrollWidth > el.clientWidth) {
      const c = center.current ?? 0.5;
      el.scrollLeft = c * el.scrollWidth - el.clientWidth / 2;
    }
    measure();
  }, [zoom, measure]);
  useEffect(() => {
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [measure]);
  const changeZoom = (z: number) => {
    const el = scroller.current;
    if (el) center.current = (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth;
    setZoom(z);
  };
  const jump = (fraction: number) => {
    const el = scroller.current;
    if (el) el.scrollTo({ left: fraction * el.scrollWidth - el.clientWidth / 2, behavior: "smooth" });
  };

  // 열 표시: 각 열의 맨 왼쪽·오른쪽 좌석 바깥 칸
  const rowEnds = new Map<string, { row: number; min: number; max: number }>();
  for (const c of cells) {
    const e = rowEnds.get(c.row);
    rowEnds.set(c.row, e ? { row: c.gridRow, min: Math.min(e.min, c.col), max: Math.max(e.max, c.col) } : { row: c.gridRow, min: c.col, max: c.col });
  }

  // "전체": 화면 너비에 객석 전체가 들어가도록 좌석 크기를 계산한다(최대 1.125rem).
  const [fitPx, setFitPx] = useState<number | null>(null);
  useEffect(() => {
    const el = scroller.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      const gap = 2;
      const cs = getComputedStyle(el);
      const inner = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      setFitPx(Math.max(6, Math.min(18, Math.floor((inner - gap * (colCount - 1)) / colCount))));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [colCount]);
  const z = zoom === 0 && fitPx !== null ? { ...ZOOM[0], seat: `${fitPx}px`, gap: "2px" } : ZOOM[zoom];
  // "전체"에서 좌석이 작으면(손가락으로 정확히 누르기 어려운 크기) 좌석을 누를 때 선택하지 않고 그 위치를 확대한다.
  // 선택 상태는 상위(SeatPicker)가 들고 있어 확대·축소해도 유지된다. 번호는 "전체"에서 숨기고 aria-label은 그대로 둔다.
  const overview = zoom === 0;
  const tapToZoom = overview && (fitPx ?? 0) < 16;
  const focusAfterZoom = useRef<string | null>(null);
  useEffect(() => {
    const k = focusAfterZoom.current;
    if (!k) return;
    focusAfterZoom.current = null;
    scroller.current?.querySelector<HTMLButtonElement>(`[data-seat="${k}"]`)?.focus({ preventScroll: true });
  }, [zoom]);
  const zoomTo = (c: BoundCell) => {
    center.current = (c.col - c0 + 0.5) / colCount;
    focusAfterZoom.current = c.key;
    setZoom(1);
  };
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SeatLegend compact withMissing={missing > 0} />
        <div role="group" aria-label="배치도 크기" className="inline-flex overflow-hidden rounded-[0.25rem] border border-rule text-[0.8125rem]">
          {ZOOM.map((o, i) => (
            <button
              key={o.label}
              type="button"
              aria-pressed={zoom === i}
              onClick={() => changeZoom(i)}
              data-zoom={i}
              className={"min-h-10 px-2.5 sm:px-3.5 " + (zoom === i ? "bg-char font-semibold text-white" : "bg-paper text-char-2 hover:text-char") + (i > 0 ? " border-l border-rule" : "")}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>
      {missing > 0 && (
        <p role="status" className="border-l-2 border-char bg-wash px-3 py-2 text-xs text-char-2" data-missing-seats={missing}>
          배치도의 좌석 {missing}석에 대한 판매 정보가 없어 선택할 수 없습니다(점선 칸). 운영팀이 확인 중입니다.
        </p>
      )}
    {tapToZoom && (
      <p className="text-[0.75rem] font-medium text-char-2" data-overview-hint>
        전체 보기입니다. 좌석을 누르면 그 위치가 확대되고, 확대된 화면에서 좌석을 선택할 수 있습니다.
      </p>
    )}
    <div ref={scroller} onScroll={measure} className="-mx-5 overflow-x-auto px-5 pb-2 sm:mx-0 sm:px-0" data-seat-scroll data-layout-version={version} data-zoom-level={zoom}>
      <div className="mx-auto flex w-max min-w-full flex-col items-center gap-4">
        {/* 무대: 좌석과 같은 격자 열에 맞춰 원본 안내도의 가로 범위(C3~C21 열)로 그린다. */}
        <div
          className="grid"
          aria-hidden
          data-stage={`${layout.stage.from}-${layout.stage.to}`}
          style={{ ["--seat" as string]: z.seat, columnGap: z.gap, gridTemplateColumns: `repeat(${colCount}, var(--seat))` }}
        >
          <div
            className="flex h-7 items-center justify-center rounded-[0.25rem] bg-char text-[0.625rem] font-semibold tracking-[0.4em] text-white"
            style={{ gridColumn: `${layout.stage.from - c0 + 1} / ${layout.stage.to - c0 + 2}` }}
          >
            STAGE
          </div>
        </div>
        <div
          role="group"
          aria-label={`${layout.name} 좌석 배치도`}
          className="grid"
          style={{ ["--seat" as string]: z.seat, gap: z.gap, gridTemplateColumns: `repeat(${colCount}, var(--seat))`, gridTemplateRows: `repeat(${rowCount}, var(--seat))`, fontSize: zoom === 0 ? "0.5rem" : zoom === 2 ? "0.8125rem" : undefined }}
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
                aria-label={`${s.label}, ${formatWon(s.price)}, ${selected ? "선택한 좌석" : SEAT_STATE_LABEL[s.state]}${tapToZoom ? ", 누르면 이 위치를 확대합니다" : ""}`}
                data-tap-zoom={tapToZoom || undefined}
                onClick={() => (tapToZoom ? zoomTo(c) : selectable && onToggle(s))}
                style={pos}
                className={
                  SEAT +
                  " " +
                  (selected ? SELECTED : available ? AVAILABLE : UNAVAILABLE) +
                  (available && !selectable ? " cursor-not-allowed" : "") +
                  (failedIds.has(s.sessionSeatId) ? " ring-2 ring-char ring-offset-2 ring-offset-paper" : "")
                }
              >
                {overview ? null : c.number}
              </button>
            );
          })}
        </div>
      </div>
    </div>
    <div className="flex items-center justify-between gap-3"><p className="text-xs text-char-3">좌우로 밀거나 미니맵을 눌러 이동하세요.</p><Overview cells={cells} cols={layout.cols} rows={layout.rows} stage={layout.stage} selectedIds={selectedIds} view={view} onJump={jump} /></div>
    <p className="text-[0.6875rem] text-char-3">배치도는 좌석 위치 안내용이며 실제 거리·비율과 다를 수 있습니다.</p>
    </div>
  );
}

/** 전체 객석 미니맵: 좌석 상태(선택 가능·선택함·불가)와 지금 화면에 보이는 영역. 누르면 그 위치로 이동한다. */
function Overview({ cells, cols, rows, stage, selectedIds, view, onJump }: { cells: BoundCell[]; cols: [number, number]; rows: [number, number]; stage: { from: number; to: number }; selectedIds: ReadonlySet<string>; view: { left: number; width: number }; onJump: (fraction: number) => void }) {
  const W = 3.5;
  const w = (cols[1] - cols[0] + 1) * W;
  const top = W * 2; // 무대 띠
  const h = (rows[1] - rows[0] + 1) * W + top;
  return (
    <button
      type="button"
      aria-label="전체 객석 미니맵. 누르면 해당 위치로 이동합니다."
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        onJump((e.clientX - r.left) / r.width);
      }}
      className="relative shrink-0 rounded-[0.25rem] border border-rule bg-paper p-1"
      data-overview
    >
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden className="block">
        <rect x={(stage.from - cols[0]) * W} y={0} width={(stage.to - stage.from + 1) * W - 0.8} height={W} fill="#1f1f22" rx={0.6} data-overview-stage />
        {cells.map((c) => {
          const sel = c.seat && selectedIds.has(c.seat.sessionSeatId);
          const fill = !c.seat ? "none" : sel ? "#1f1f22" : c.seat.state === "AVAILABLE" ? "#9a9aa2" : "#e4e4e8";
          return <rect key={c.key} x={(c.col - cols[0]) * W} y={(c.gridRow - rows[0]) * W + top} width={W - 0.8} height={W - 0.8} fill={fill} stroke={c.seat ? "none" : "#c8c8cc"} strokeWidth={0.4} />;
        })}
        {view.width < 1 && <rect x={view.left * w} y={0.3} width={view.width * w} height={h - 0.6} fill="none" stroke="#1f1f22" strokeWidth={0.9} rx={1} data-viewport />}
      </svg>
    </button>
  );
}

function RowLabel({ label, col, gridRow }: { label: string; col: number; gridRow: number }) {
  return (
    <span aria-hidden className="grid place-items-center text-[0.6875rem] font-medium text-char-3" style={{ gridColumn: col, gridRow }}>
      {label}
    </span>
  );
}
