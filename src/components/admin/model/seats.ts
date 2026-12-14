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
import type { AdminSeat, OrderDetail, SeatDisplayStatus } from "../api/types";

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

/**
 * 화면 표시 분류. RESERVE(예비 사석)는 서버가 구분해 줄 때(현재는 데모 데이터만)만 쓰고, 그 밖의 차단은 BLOCKED.
 * 실서버 응답에는 reserve 필드가 없으므로 실제 운영 화면에서 사석을 추정하지 않는다.
 */
export type SeatView = SeatDisplayStatus | "RESERVE" | "INVITATION";
export const SEAT_VIEWS: readonly SeatView[] = ["AVAILABLE", "HELD", "SOLD", "RESERVE", "BLOCKED", "INVITATION"];

export function seatView(seat: AdminSeat): SeatView {
  if(seat.fieldKind==="INVITATION")return "INVITATION";
  if(seat.fieldKind==="WALK_IN")return "SOLD";
  return seat.displayStatus === "BLOCKED" && (seat.reserve === true || seat.blockKind==="APPROVED_RESERVE") ? "RESERVE" : seat.displayStatus;
}

export type SeatCounts = Record<SeatView, number> & { total: number; sellable: number };

/** sellable = 판매 대상(판매 가능 + 점유 + 판매 완료). 차단·사석은 제외. */
export function seatCounts(seats: readonly AdminSeat[]): SeatCounts {
  const c: SeatCounts = { AVAILABLE: 0, HELD: 0, SOLD: 0, BLOCKED: 0, RESERVE: 0, INVITATION: 0, total: seats.length, sellable: 0 };
  for (const s of seats) c[seatView(s)] += 1;
  c.sellable = c.AVAILABLE + c.HELD + c.SOLD;
  return c;
}

export type SeatOp = "BLOCK" | "UNBLOCK";
export type SeatOpCheck = { ok: true; note?: string } | { ok: false; reason: string };

export function canChangeSeat(seat: AdminSeat, op: SeatOp): SeatOpCheck {
  if(seat.fieldKind)return {ok:false,reason:"초청 또는 현장 판매로 배정된 좌석입니다."};
  if (seat.status === "SOLD") return { ok: false, reason: "판매 완료 좌석은 변경할 수 없습니다." };
  if (seat.displayStatus === "HELD") return { ok: false, reason: "예매 진행 중(임시 점유) 좌석은 변경할 수 없습니다." };
  if (op === "BLOCK") {
    if (seat.status === "BLOCKED") return { ok: false, reason: "이미 차단된 좌석입니다." };
    if (seat.hasLiveHold) return { ok: true, note: "만료된 점유가 남아 있어 서버가 정리한 뒤 차단 여부를 판단합니다." };
    return { ok: true };
  }
  if (seat.status !== "BLOCKED") return { ok: false, reason: "차단된 좌석만 해제할 수 있습니다." };
  if (seat.hasLiveHold) return { ok: false, reason: "점유 기록이 남아 있어 해제할 수 없습니다. 잠시 후 다시 조회하세요." };
  if(seat.blockKind==="RESTRICTED")return {ok:false,reason:"개방 승인이 없는 사석 또는 판매 제한 좌석입니다."};
  return { ok: true };
}

export function seatName(seat: AdminSeat): string {
  if (seat.seatLabel) return seat.seatLabel;
  const parts = [seat.sectionName, seat.rowLabel ? `${seat.rowLabel}열` : null, `${seat.seatNumber}번`].filter(Boolean);
  return parts.join(" ");
}

/** 한 번에 처리할 최대 좌석 수(서버는 좌석 1개씩 처리 — 순차 호출 수 제한). */
export const SEAT_BATCH_MAX = 50;

/** 좌석별 결과. skipped = 앞선 오류(세션 만료·권한 거부 등)로 요청을 보내지 않은 좌석 — 결과 집계에서 빠뜨리지 않는다. */
export interface SeatOpResult {
  seatId: string;
  ok: boolean;
  changed?: boolean;
  skipped?: boolean;
  message?: string;
}

export function summarizeResults(results: readonly SeatOpResult[]): { changed: number; unchanged: number; failed: number; skipped: number; total: number } {
  let changed = 0,
    unchanged = 0,
    failed = 0,
    skipped = 0;
  for (const r of results) {
    if (r.skipped) skipped++;
    else if (!r.ok) failed++;
    else if (r.changed) changed++;
    else unchanged++;
  }
  return { changed, unchanged, failed, skipped, total: results.length };
}

/** 일괄 작업을 멈추는 오류: 세션 만료·권한 거부·환경 비활성(이후 좌석도 같은 이유로 실패한다). */
const STOP_CODES = new Set(["ADMIN_AUTH_REQUIRED", "ADMIN_PERMISSION_DENIED", "ADMIN_AUTH_UNAVAILABLE", "MFA_SESSION_REQUIRED"]);

/**
 * 좌석을 하나씩 순서대로 변경한다(서버는 좌석 1개 단위). 중단되면 남은 좌석을 skipped로 모두 남겨
 * '요청한 좌석 수 = 결과 수'가 항상 성립한다.
 */
export async function runSeatBatch(
  targets: readonly { id: string }[],
  change: (seatId: string) => Promise<{ changed: boolean }>,
  describe: (e: unknown) => string,
): Promise<SeatOpResult[]> {
  const out: SeatOpResult[] = [];
  let stopped: string | null = null;
  for (const seat of targets) {
    if (stopped !== null) {
      out.push({ seatId: seat.id, ok: false, skipped: true, message: `요청하지 않음 — ${stopped}` });
      continue;
    }
    try {
      const r = await change(seat.id);
      out.push({ seatId: seat.id, ok: true, changed: r.changed });
    } catch (e) {
      out.push({ seatId: seat.id, ok: false, message: describe(e) });
      const code = (e as { code?: unknown } | null)?.code;
      if (typeof code === "string" && STOP_CODES.has(code)) stopped = "앞 좌석에서 세션·권한 오류가 발생해 중단했습니다.";
    }
  }
  return out;
}

/** Active order seats are derived from the current seat map, not historical/void order items. */
export function seatBookingSummary(order: OrderDetail, focused: AdminSeat, seats: readonly AdminSeat[], sessionId: string): { labels: string[]; ticketStatus: string | null } | null {
  if (order.id !== focused.orderId || order.sessionId !== sessionId || !["SOLD", "HELD"].includes(seatView(focused))) return null;
  const owned = new Map(seats.filter(s => s.orderId === order.id && ["SOLD", "HELD"].includes(seatView(s))).map(s => [s.id, s]));
  const current = order.items.filter(i => {
    const s = owned.get(i.sessionSeatId);
    if (!s) return false;
    return seatView(s) === "SOLD" ? i.ticketStatus === "ISSUED" || i.ticketStatus === "USED" : i.ticketStatus === null && (i.holdStatus === "ACTIVE" || i.holdStatus === "CONFIRMING");
  });
  const selected = current.find(i => i.sessionSeatId === focused.id);
  if (!selected) return null;
  const labels = [...new Set(current.map(i => i.sessionSeatId))].map(id => seatName(owned.get(id)!));
  labels.sort((a,b)=>a.localeCompare(b,"ko",{numeric:true}));
  return { labels, ticketStatus: selected.ticketStatus };
}
