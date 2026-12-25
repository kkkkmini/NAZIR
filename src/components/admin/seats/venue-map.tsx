"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { AdminSeat } from "../api/types";
import { SEAT_STATUS, labelOf } from "../model/labels";
import { seatView, type SeatView } from "../model/seats";
import { rowEnds, type BoundCell, type VenueLayout } from "../venue/layout";

export const VIEW_LABEL: Record<SeatView, string> = {
  AVAILABLE: "판매 가능",
  HELD: "임시 점유",
  SOLD: "판매 완료",
  RESERVE: "예비 사석",
  BLOCKED: "판매 차단",
};

/**
 * 루미나아트홀 실제 배치도(Track B 워크북 좌표, A-1과 같은 원본). 무대는 위쪽, A열이 무대에 가장 가깝다.
 * - 좌석 위치는 번들 배치, 상태는 서버 좌석 값(AdminSeat)만 쓴다. 서버 좌석이 없는 위치는 선택할 수 없는 빈칸.
 * - 좌석은 버튼이며 방향키로 이동한다(로빙 tabindex: 탭 순서에는 좌석 하나만 들어간다). Space/Enter로 선택.
 * - 열 이름(A~J)을 누르면 그 열의 좌석을 한꺼번에 선택·해제한다(현재 강조 필터가 있으면 그 상태 좌석만).
 */
export function VenueMap({
  layout,
  cells,
  selected,
  filter,
  focusId,
  onToggle,
  onRow,
  onFocusSeat,
}: {
  layout: VenueLayout;
  cells: BoundCell[];
  selected: ReadonlySet<string>;
  filter: SeatView | "ALL";
  focusId: string | null;
  onToggle: (seat: AdminSeat) => void;
  onRow: (row: string) => void;
  onFocusSeat: (seat: AdminSeat) => void;
}) {
  const [c0, c1] = layout.cols;
  const [r0, r1] = layout.rows;
  const gridRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  // 화면 맞춤(R15): 배치도 원래 크기를 재서 영역 폭에 맞게 줄인다. 확대하면 영역 안에서 스크롤로 이동(팬)한다.
  const [size, setSize] = useState<{ box: number; w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState<number | null>(null);
  useEffect(() => {
    const box = boxRef.current;
    const inner = innerRef.current;
    if (!box || !inner || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setSize({ box: box.clientWidth, w: inner.offsetWidth, h: inner.offsetHeight }));
    ro.observe(box);
    ro.observe(inner);
    return () => ro.disconnect();
  }, []);
  const fit = size && size.w > 0 ? Math.min(1, (size.box - 4) / size.w) : 1;
  const scale = zoom ?? fit;
  const setScale = (next: number | null) => {
    setZoom(next === null ? null : Math.min(2.5, Math.max(fit, next)));
    // 확대 기준을 가운데로 유지
    requestAnimationFrame(() => {
      const el = boxRef.current;
      if (el) el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
    });
  };
  const live = cells.filter((c): c is BoundCell & { seat: AdminSeat } => c.seat !== null);
  const [active, setActive] = useState<string | null>(null);
  const activeId = active && live.some((c) => c.seat.id === active) ? active : (live[0]?.seat.id ?? null);

  function move(e: KeyboardEvent<HTMLDivElement>) {
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!dir) return;
    const cur = live.find((c) => c.seat.id === activeId);
    if (!cur) return;
    e.preventDefault();
    const [dx, dy] = dir;
    let best: (typeof live)[number] | null = null;
    let bestScore = Infinity;
    for (const c of live) {
      if (c === cur) continue;
      const ddx = c.col - cur.col;
      const ddy = c.gridRow - cur.gridRow;
      if (dx !== 0 && (ddy !== 0 || Math.sign(ddx) !== dx)) continue;
      if (dy !== 0 && Math.sign(ddy) !== dy) continue;
      const score = dx !== 0 ? Math.abs(ddx) : Math.abs(ddy) * 100 + Math.abs(ddx);
      if (score < bestScore) {
        bestScore = score;
        best = c;
      }
    }
    if (best) {
      setActive(best.seat.id);
      onFocusSeat(best.seat);
      gridRef.current?.querySelector<HTMLButtonElement>(`[data-seat-id="${best.seat.id}"]`)?.focus();
    }
  }

  return (
    <div className="adm-venue-frame">
      <div className="adm-zoom" role="group" aria-label="배치도 확대·축소">
        <button type="button" className="adm-btn adm-btn-sm" onClick={() => setScale(scale / 1.25)} disabled={scale <= fit + 0.001} aria-label="축소">
          −
        </button>
        <span className="adm-zoom-val" aria-live="polite">
          {Math.round(scale * 100)}%
        </span>
        <button type="button" className="adm-btn adm-btn-sm" onClick={() => setScale(scale * 1.25)} disabled={scale >= 2.5} aria-label="확대">
          +
        </button>
        <button type="button" className="adm-btn adm-mobile-enlarge" onClick={()=>setScale(1.5)}>크게 보기</button>
        <button type="button" className="adm-btn adm-btn-sm" onClick={() => setScale(null)} disabled={zoom === null}>
          화면 맞춤
        </button>
      </div>
    <div className="adm-venue" data-layout-version={layout.version} data-zoomed={zoom !== null && zoom > fit ? "true" : undefined} ref={boxRef}>
      <div className="adm-venue-scaled" style={size ? { width: size.w * scale, height: size.h * scale } : undefined}>
      <div className="adm-venue-inner" ref={innerRef} style={{ transform: `scale(${scale})` }} data-scale={scale.toFixed(3)}>
        <div className="adm-stage-grid" aria-hidden="true" style={{ gridTemplateColumns: `repeat(${c1 - c0 + 1}, var(--seat))` }}>
          <div className="adm-stage" data-stage style={{ gridColumn: `${layout.stage.from - c0 + 1} / ${layout.stage.to - c0 + 2}` }}>
            STAGE · 무대
          </div>
        </div>
        <div
          ref={gridRef}
          role="group"
          aria-label={`${layout.name} 좌석 배치도 — 방향키로 이동, Space로 선택`}
          className="adm-venue-grid"
          style={{ gridTemplateColumns: `repeat(${c1 - c0 + 1}, var(--seat))`, gridTemplateRows: `repeat(${r1 - r0 + 1}, var(--seat))` }}
          onKeyDown={move}
          data-venue-grid
        >
          {rowEnds(cells).flatMap((e) => [
            <button key={`l-${e.row}`} type="button" tabIndex={-1} className="adm-vrow" style={{ gridColumn: e.min - 1 - c0 + 1, gridRow: e.gridRow - r0 + 1 }} onClick={() => onRow(e.row)} title={`${e.row}열 전체 선택·해제`} aria-label={`${e.row}열 전체 선택·해제`}>
              {e.row}
            </button>,
            <span key={`r-${e.row}`} aria-hidden="true" className="adm-vrow" style={{ gridColumn: e.max + 1 - c0 + 1, gridRow: e.gridRow - r0 + 1, cursor: "default" }}>
              {e.row}
            </span>,
          ])}
          {layout.marks.map((m, i) => (
            <span key={i} aria-hidden="true" className="adm-vmark" style={{ gridColumn: `${m.col - c0 + 1} / span ${m.span}`, gridRow: m.gridRow - r0 + 1 }}>
              {m.label}
            </span>
          ))}
          {cells.map((c) => {
            const pos = { gridColumn: c.col - c0 + 1, gridRow: c.gridRow - r0 + 1 };
            if (!c.seat) return <span key={c.key} className="adm-vseat" data-view="ABSENT" style={pos} title={`${c.row}열 ${c.number}번 — 서버 좌석 데이터 없음`} aria-hidden="true" />;
            const s = c.seat;
            const view = seatView(s);
            const isSel = selected.has(s.id);
            return (
              <button
                key={c.key}
                type="button"
                className="adm-vseat"
                data-seat={c.key}
                data-seat-id={s.id}
                data-view={view}
                data-dim={filter !== "ALL" && view !== filter ? "true" : undefined}
                data-focus={focusId === s.id ? "true" : undefined}
                aria-pressed={isSel}
                aria-label={`${c.row}열 ${c.number}번, ${VIEW_LABEL[view]}${isSel ? ", 선택됨" : ""}`}
                title={`${c.row}열 ${c.number}번 · ${VIEW_LABEL[view]}`}
                tabIndex={s.id === activeId ? 0 : -1}
                style={pos}
                onFocus={() => setActive(s.id)}
                onClick={() => {
                  setActive(s.id);
                  onToggle(s);
                }}
              >
                {c.number}
              </button>
            );
          })}
        </div>
      </div>
      </div>
    </div>
      <p className="adm-venue-note">배치도는 좌석 위치 안내용이며 실제 거리·비율과 다를 수 있습니다(무대·출입구·콘솔은 원본 배치도 기준 대략 위치).</p>
    </div>
  );
}

export function SeatLegend({ views }: { views: readonly SeatView[] }) {
  return (
    <div className="adm-legend" aria-label="좌석 상태 범례">
      {views.map((v) => (
        <span key={v}>
          <span className="adm-swatch adm-vseat" data-view={v} style={{ width: 14, height: 14 }} aria-hidden="true" />
          {VIEW_LABEL[v]}
        </span>
      ))}
      <span>
        <span className="adm-swatch" style={{ width: 14, height: 14, background: "#1d1d1f", border: "1px solid #1d1d1f", borderRadius: 3 }} aria-hidden="true" />
        선택한 좌석
      </span>
    </div>
  );
}

/** 배치도를 쓸 수 없을 때(버전 불일치 등)의 대체 표시: 서버 좌석을 열·번호 순으로만 나열한다(위치 추정 없음). */
export function SeatRowsFallback({ seats, selected, filter, onToggle }: { seats: AdminSeat[]; selected: ReadonlySet<string>; filter: SeatView | "ALL"; onToggle: (s: AdminSeat) => void }) {
  const rows = new Map<string, AdminSeat[]>();
  for (const s of seats) rows.set(s.rowLabel ?? "-", [...(rows.get(s.rowLabel ?? "-") ?? []), s]);
  return (
    <div className="adm-venue">
      {[...rows.entries()].map(([row, list]) => (
        <div key={row} style={{ display: "flex", gap: 4, marginBottom: 4, alignItems: "center" }}>
          <span className="adm-vrow" aria-hidden="true">
            {row}
          </span>
          {list
            .slice()
            .sort((a, b) => a.seatNumber.localeCompare(b.seatNumber, "ko", { numeric: true }))
            .map((s) => {
              const v = seatView(s);
              return (
                <button key={s.id} type="button" className="adm-vseat" data-view={v} data-dim={filter !== "ALL" && v !== filter ? "true" : undefined} aria-pressed={selected.has(s.id)} aria-label={`${s.seatLabel ?? s.seatNumber} ${labelOf(SEAT_STATUS, v).label}`} onClick={() => onToggle(s)}>
                  {s.seatNumber}
                </button>
              );
            })}
        </div>
      ))}
    </div>
  );
}
