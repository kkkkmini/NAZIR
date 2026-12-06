import type { AdminSeat } from "../api/types";
import { bindVenueLayout, type BindFailure, type BoundCell as VenueCell, type LayoutBinding as VenueBinding, type LayoutSeat } from "@/components/venue/layout";

export { LUMINA_LAYOUT_VERSION, layoutFor } from "@/components/venue/layout";
export type { BindFailure, LayoutSeat, VenueLayout } from "@/components/venue/layout";

export type BoundCell = VenueCell<AdminSeat>;
export type LayoutBinding = VenueBinding<AdminSeat>;

export const BIND_FAILURE_TEXT: Record<BindFailure, string> = {
  UNKNOWN_VERSION: "서버의 좌석 배치 버전을 확인할 수 없거나 등록된 배치도와 다릅니다.",
  EMPTY: "이 회차에 좌석 데이터가 없습니다.",
  DUPLICATE_KEY: "서버 좌석 키가 중복되어 배치도에 표시할 수 없습니다.",
  DUPLICATE_SEAT_ID: "서버 좌석 ID가 중복되어 배치도에 표시할 수 없습니다.",
  UNEXPECTED_KEY: "배치도에 없는 좌석 키가 있어 배치도에 표시할 수 없습니다.",
};

export function bindLayout(version: string | null | undefined, seats: readonly AdminSeat[]): LayoutBinding {
  return bindVenueLayout(version, seats, (seat) => seat.id);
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
