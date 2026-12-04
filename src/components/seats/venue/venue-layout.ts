import type { SeatView } from "@/server/seats/seat-types";
import { LUMINA_SEATS } from "./lumina-seats.generated";

/**
 * Bundled venue layouts (physical geometry only) and the fail-closed binding of server seats onto them
 * (TRACK_A_LAYOUT_HANDOFF: SVG key ↔ API key, server status/price, missing/duplicate/unexpected/version → no selection).
 *
 * - A layout is chosen ONLY by the exact server seat-map version (venues.seat_map_version). Unknown version → refused.
 * - API seat.key (seats.svg_seat_id) must be unique and present in the layout; seat ids (session_seats.id) unique.
 * - A layout position without an API seat is drawn as a non-selectable "판매하지 않는 좌석"; it is never invented.
 * - Order creation always uses SeatView.sessionSeatId from the server, never the layout key.
 * Pure and deterministic: used on the server (page loader) and in unit tests.
 */

export type LayoutSeat = { key: string; row: string; number: string; col: number; gridRow: number };

export type VenueLayout = {
  version: string;
  name: string;
  seats: readonly LayoutSeat[];
  /** Grid extent (1-based, inclusive) used for drawing. */
  cols: [number, number];
  rows: [number, number];
  /** Non-interactive reference marks, drawn approximately (not to scale). */
  marks: { label: string; col: number; gridRow: number; span?: number }[];
  /**
   * 무대 가로 범위(좌석 격자 열, 포함). 원본 안내도 사진(docs/design/reference/lumina-art-hall-seat-guide.jpg) 실측:
   * 무대 왼쪽 끝은 B1 왼쪽 약 2석 = C3 열, 오른쪽 끝은 A16 오른쪽 = C21·E22·G24 열. Track B 자료에는 무대 치수가 없다.
   */
  stage: { from: number; to: number };
};

/** Version string the venue record must carry for this layout. Track F's import must use exactly this value. */
export const LUMINA_LAYOUT_VERSION = "lumina-final_250407-basic";

function build(): VenueLayout {
  const seats = LUMINA_SEATS.map(([key, row, number, col, gridRow]) => ({ key, row, number, col, gridRow }));
  const cs = seats.map((s) => s.col);
  const rs = seats.map((s) => s.gridRow);
  return {
    version: LUMINA_LAYOUT_VERSION,
    name: "루미나아트홀",
    seats,
    cols: [Math.min(...cs) - 2, Math.max(...cs) + 1],
    rows: [Math.min(...rs), Math.max(...rs) + 1],
    marks: [
      { label: "출입구", col: Math.min(...cs) - 2, gridRow: 8, span: 2 },
      { label: "출입구", col: Math.max(...cs) - 2, gridRow: Math.max(...rs) + 1, span: 3 },
      { label: "콘솔", col: Math.min(...cs) + 1, gridRow: Math.max(...rs) - 1, span: 3 },
    ],
    stage: { from: colOf(seats, "seat-c-03"), to: colOf(seats, "seat-c-21") },
  };
}

function colOf(seats: readonly LayoutSeat[], key: string): number {
  const s = seats.find((x) => x.key === key);
  if (!s) throw new Error(`layout anchor ${key} missing`);
  return s.col;
}

const LAYOUTS: Record<string, VenueLayout> = { [LUMINA_LAYOUT_VERSION]: build() };

export function layoutFor(version: string | null): VenueLayout | null {
  return version ? (LAYOUTS[version] ?? null) : null;
}

export type BoundCell = LayoutSeat & { seat: SeatView | null };

export type LayoutBinding =
  | { ok: true; version: string; cells: BoundCell[]; missing: number }
  | { ok: false; reason: "UNKNOWN_VERSION" | "DUPLICATE_KEY" | "DUPLICATE_SEAT_ID" | "UNEXPECTED_KEY" | "EMPTY" };

export function bindLayout(version: string | null, seats: readonly SeatView[]): LayoutBinding {
  const layout = layoutFor(version);
  if (!layout) return { ok: false, reason: "UNKNOWN_VERSION" };
  if (seats.length === 0) return { ok: false, reason: "EMPTY" };
  const byKey = new Map<string, SeatView>();
  const ids = new Set<string>();
  for (const s of seats) {
    if (byKey.has(s.svgSeatId)) return { ok: false, reason: "DUPLICATE_KEY" };
    if (ids.has(s.sessionSeatId)) return { ok: false, reason: "DUPLICATE_SEAT_ID" };
    byKey.set(s.svgSeatId, s);
    ids.add(s.sessionSeatId);
  }
  const known = new Set(layout.seats.map((s) => s.key));
  for (const k of byKey.keys()) if (!known.has(k)) return { ok: false, reason: "UNEXPECTED_KEY" };
  const cells = layout.seats.map((l) => ({ ...l, seat: byKey.get(l.key) ?? null }));
  return { ok: true, version: layout.version, cells, missing: cells.filter((c) => !c.seat).length };
}
