/**
 * 관리자 좌석 배치도 — 물리 배치(번들)와 서버 좌석의 결합. 순수 함수(단위 테스트 대상).
 *
 * A-1(src/components/seats/venue/venue-layout.ts)과 같은 규칙을 따른다(TRACK_A_LAYOUT_HANDOFF):
 * - 배치는 서버 좌석 배치 버전(venues.seat_map_version)이 정확히 일치할 때만 쓴다. 모르는 버전 → 거부.
 * - 서버 좌석 키(seats.svg_seat_id)는 유일해야 하고 배치에 있어야 한다. 하나라도 어긋나면 배치도를 쓰지 않는다(실패 시 닫힘).
 * - 배치에 있으나 서버 좌석이 없는 위치는 '좌석 데이터 없음'으로만 그리고, 상태를 만들지 않는다.
 * - 작업 대상 식별자는 항상 서버의 session_seats.id(AdminSeat.id)이며 배치 키를 쓰지 않는다.
 * A-1과 코드가 중복된다 — 프런트 통합 때 공통 좌석 배치 모델로 합친다(A2_ADMIN_FRONTEND.md §A-1 통합 주의).
 */
import type { AdminSeat } from "../api/types";
import { LUMINA_SEATS } from "./lumina-seats.generated";

export interface LayoutSeat {
  key: string;
  row: string;
  number: string;
  col: number;
  gridRow: number;
}

export interface VenueLayout {
  version: string;
  name: string;
  seats: readonly LayoutSeat[];
  cols: [number, number];
  rows: [number, number];
  /** 위치 안내용 표시(대략적 위치, 비율 아님). A-1과 같은 위치. */
  marks: { label: string; col: number; gridRow: number; span: number }[];
  /**
   * 무대 가로 범위(격자 열, 양끝 포함). 원본 배치도 사진(docs/design/reference/lumina-art-hall-seat-guide.jpg)에서
   * 무대 폭(x≈370~1060)을 좌석 간격(A1 x≈470=13열, A16 x≈1015=29열 → 약 34px/열)으로 환산한 값: 약 10~30열.
   * 무대는 좌석 블록 가운데가 아니라 통로(21열) 기준 약간 왼쪽에 치우쳐 있다. 원본 xlsx가 저장소에 없어 사진 기반 추정이다.
   */
  stage: { from: number; to: number };
}

/** 서버 venues.seat_map_version 값. A-1·Track F import와 같은 문자열이어야 한다. */
export const LUMINA_LAYOUT_VERSION = "lumina-final_250407-basic";

function build(): VenueLayout {
  const seats = LUMINA_SEATS.map(([key, row, number, col, gridRow]) => ({ key, row, number, col, gridRow }));
  const cs = seats.map((s) => s.col);
  const rs = seats.map((s) => s.gridRow);
  const minC = Math.min(...cs);
  const maxC = Math.max(...cs);
  const maxR = Math.max(...rs);
  return {
    version: LUMINA_LAYOUT_VERSION,
    name: "루미나아트홀",
    seats,
    cols: [minC - 2, maxC + 1],
    rows: [Math.min(...rs), maxR + 1],
    stage: { from: 10, to: 30 },
    marks: [
      { label: "출입구", col: minC - 2, gridRow: 8, span: 2 },
      { label: "출입구", col: maxC - 2, gridRow: maxR + 1, span: 3 },
      { label: "콘솔", col: minC + 1, gridRow: maxR - 1, span: 3 },
    ],
  };
}

const LAYOUTS: Record<string, VenueLayout> = { [LUMINA_LAYOUT_VERSION]: build() };

export function layoutFor(version: string | null | undefined): VenueLayout | null {
  return version ? (LAYOUTS[version] ?? null) : null;
}

export interface BoundCell extends LayoutSeat {
  seat: AdminSeat | null;
}

export type BindFailure = "UNKNOWN_VERSION" | "EMPTY" | "DUPLICATE_KEY" | "DUPLICATE_SEAT_ID" | "UNEXPECTED_KEY";
export type LayoutBinding = { ok: true; layout: VenueLayout; cells: BoundCell[]; missing: number } | { ok: false; reason: BindFailure };

export const BIND_FAILURE_TEXT: Record<BindFailure, string> = {
  UNKNOWN_VERSION: "서버의 좌석 배치 버전을 확인할 수 없거나 등록된 배치도와 다릅니다.",
  EMPTY: "이 회차에 좌석 데이터가 없습니다.",
  DUPLICATE_KEY: "서버 좌석 키가 중복되어 배치도에 표시할 수 없습니다.",
  DUPLICATE_SEAT_ID: "서버 좌석 ID가 중복되어 배치도에 표시할 수 없습니다.",
  UNEXPECTED_KEY: "배치도에 없는 좌석 키가 있어 배치도에 표시할 수 없습니다.",
};

export function bindLayout(version: string | null | undefined, seats: readonly AdminSeat[]): LayoutBinding {
  const layout = layoutFor(version);
  if (!layout) return { ok: false, reason: "UNKNOWN_VERSION" };
  if (seats.length === 0) return { ok: false, reason: "EMPTY" };
  const byKey = new Map<string, AdminSeat>();
  const ids = new Set<string>();
  for (const s of seats) {
    if (byKey.has(s.svgSeatId)) return { ok: false, reason: "DUPLICATE_KEY" };
    if (ids.has(s.id)) return { ok: false, reason: "DUPLICATE_SEAT_ID" };
    byKey.set(s.svgSeatId, s);
    ids.add(s.id);
  }
  const known = new Set(layout.seats.map((s) => s.key));
  for (const k of byKey.keys()) if (!known.has(k)) return { ok: false, reason: "UNEXPECTED_KEY" };
  const cells = layout.seats.map((l) => ({ ...l, seat: byKey.get(l.key) ?? null }));
  return { ok: true, layout, cells, missing: cells.filter((c) => !c.seat).length };
}

/** 열 이름표 위치: 각 열의 가장 왼쪽·오른쪽 좌석 바깥 칸. */
export function rowEnds(cells: readonly LayoutSeat[]): { row: string; gridRow: number; min: number; max: number }[] {
  const m = new Map<string, { row: string; gridRow: number; min: number; max: number }>();
  for (const c of cells) {
    const e = m.get(c.row);
    m.set(c.row, e ? { ...e, min: Math.min(e.min, c.col), max: Math.max(e.max, c.col) } : { row: c.row, gridRow: c.gridRow, min: c.col, max: c.col });
  }
  return [...m.values()];
}
