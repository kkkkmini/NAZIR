/**
 * 좌석 관리 화면 규칙 — 순수 함수.
 *
 * 배치: 실제 좌석 데이터(seats.section_name / row_label / seat_number, svg_seat_id)만으로 구역 → 열 → 번호 순 격자를 만든다.
 * 공연장 SVG 배치도가 아직 없으므로(E-003) 위치를 임의로 만들지 않고, 서버가 준 좌석만 서버가 준 식별자로 그린다.
 *
 * 차단/해제 가능 여부(서버 changeSeat와 같은 조건, 최종 판단은 서버):
 * - 판매 완료(SOLD) 좌석: 불가.
 * - 유효 점유(HELD 표시 = 결제 확인 중 또는 만료 전 점유): 불가.
 * - 만료됐지만 정리 전 점유(hasLiveHold && displayStatus≠HELD): 차단 요청 시 서버가 만료 정리 후 재판단한다.
 * - 차단: AVAILABLE → BLOCKED, 해제: BLOCKED → AVAILABLE.
 */
import type { AdminSeat, SeatDisplayStatus } from "../api/types";

export interface SeatRow {
  label: string;
  seats: AdminSeat[];
}
export interface SeatSection {
  name: string;
  rows: SeatRow[];
}

function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, "ko", { numeric: true });
}

/** 서버 정렬(구역, 열, 번호)을 보존하되 번호는 자연 정렬한다. 모든 좌석이 정확히 한 번 나타난다. */
export function seatGrid(seats: readonly AdminSeat[]): SeatSection[] {
  const sections = new Map<string, Map<string, AdminSeat[]>>();
  for (const seat of seats) {
    const sec = seat.sectionName ?? "구역 미지정";
    const row = seat.rowLabel ?? "-";
    const rows = sections.get(sec) ?? new Map<string, AdminSeat[]>();
    rows.set(row, [...(rows.get(row) ?? []), seat]);
    sections.set(sec, rows);
  }
  return [...sections.entries()].map(([name, rows]) => ({
    name,
    rows: [...rows.entries()].map(([label, list]) => ({ label, seats: [...list].sort((a, b) => naturalCompare(a.seatNumber, b.seatNumber)) })),
  }));
}

export type SeatCounts = Record<SeatDisplayStatus, number> & { total: number };

export function seatCounts(seats: readonly AdminSeat[]): SeatCounts {
  const c: SeatCounts = { AVAILABLE: 0, HELD: 0, SOLD: 0, BLOCKED: 0, total: seats.length };
  for (const s of seats) c[s.displayStatus] += 1;
  return c;
}

export type SeatOp = "BLOCK" | "UNBLOCK";
export type SeatOpCheck = { ok: true; note?: string } | { ok: false; reason: string };

export function canChangeSeat(seat: AdminSeat, op: SeatOp): SeatOpCheck {
  if (seat.status === "SOLD") return { ok: false, reason: "판매 완료 좌석은 변경할 수 없습니다." };
  if (seat.displayStatus === "HELD") return { ok: false, reason: "예매 진행 중(임시 점유) 좌석은 변경할 수 없습니다." };
  if (op === "BLOCK") {
    if (seat.status === "BLOCKED") return { ok: false, reason: "이미 차단된 좌석입니다." };
    if (seat.hasLiveHold) return { ok: true, note: "만료된 점유가 남아 있어 서버가 정리한 뒤 차단 여부를 판단합니다." };
    return { ok: true };
  }
  if (seat.status !== "BLOCKED") return { ok: false, reason: "차단된 좌석만 해제할 수 있습니다." };
  if (seat.hasLiveHold) return { ok: false, reason: "점유 기록이 남아 있어 해제할 수 없습니다. 잠시 후 다시 조회하세요." };
  return { ok: true };
}

export function seatName(seat: AdminSeat): string {
  if (seat.seatLabel) return seat.seatLabel;
  const parts = [seat.sectionName, seat.rowLabel ? `${seat.rowLabel}열` : null, `${seat.seatNumber}번`].filter(Boolean);
  return parts.join(" ");
}

/** 한 번에 처리할 최대 좌석 수(서버는 좌석 1개씩 처리 — 순차 호출 수 제한). */
export const SEAT_BATCH_MAX = 50;

export interface SeatOpResult {
  seatId: string;
  ok: boolean;
  changed?: boolean;
  message?: string;
}

export function summarizeResults(results: readonly SeatOpResult[]): { changed: number; unchanged: number; failed: number } {
  let changed = 0,
    unchanged = 0,
    failed = 0;
  for (const r of results) {
    if (!r.ok) failed++;
    else if (r.changed) changed++;
    else unchanged++;
  }
  return { changed, unchanged, failed };
}
