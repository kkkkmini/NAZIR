/**
 * 좌석·점유 화면이 서버에서 받는 데이터 형태.
 * 실제 API(GET /sessions/{id}/seats, GET /sessions/{id}/my-quota, POST /orders)가 생기면
 * 같은 형태로 매핑해 화면 컴포넌트는 바꾸지 않는다.
 */

/** 서버가 DATABASE §11.1 우선순위로 계산한 좌석 표시 상태. HELD는 DB에 저장되지 않고 계산된다. */
export type SeatState = "AVAILABLE" | "HELD" | "SOLD" | "BLOCKED";

export type SeatView = {
  /** session_seats.id — 점유 요청에 쓰는 ID */
  sessionSeatId: string;
  /** seats.svg_seat_id — 배치도와 연결하는 키 */
  svgSeatId: string;
  section: string | null;
  row: string | null;
  number: string;
  /** seats.seat_label */
  label: string;
  /** session_seats.price (원). 서버가 정한 최종 가격. DB의 bigint는 서버에서 number로 바꿔 넘긴다. */
  price: number;
  state: SeatState;
};

/** GET /sessions/{id}/my-quota */
export type QuotaView = {
  /** Per-order maximum; no cumulative cap. */
  seatLimit: number;
  /** Accounting only; not subtracted from the per-order maximum. */
  countedSeats: number;
  /** Per-order selection ceiling; activeOrderId separately gates new orders. */
  remaining: number;
  activeOrderId: string | null;
};

export type SeatMapResult =
  | { kind: "not-ready" }
  | { kind: "invalid-session" }
  /** 회차는 있으나 지금 판매 대상이 아님 — 서버가 계산한 표시 상태(Q-032/033)를 그대로 전달한다. */
  | { kind: "not-sellable"; status: import("@/server/api-contract/catalog").ApiSessionStatus }
  /**
   * 실제 공개 좌석(Step 3, 읽기 전용). 구매 한도(my-quota)와 좌석 확보(Step 5)가 연결되지 않았으므로 quota가 없다.
   * seatLimit은 회차의 maxSeatsPerOrder(서버 값)이며 남은 구매 가능 수가 아니다.
   */
  | { kind: "live-readonly"; sessionId: string; sessionStartsAt: string; seats: SeatView[]; seatLimit: number; testData: boolean }
  /**
   * 실제 좌석 선택(Step 5 POST /orders 연결). 좌석·가격·상태는 서버 값, 배치는 서버 seatMap.version과 정확히 일치하는
   * 번들 배치도에만 묶는다(venue-layout.ts). 묶기에 실패하면 layout.ok=false이며 화면은 선택을 막는다.
   * quota는 GET /sessions/{id}/my-quota(1회 주문 최대 좌석 수·진행 중 주문). 누적 한도는 없다(D-006 2026-12-01).
   */
  | {
      kind: "live";
      sessionId: string;
      sessionStartsAt: string;
      seats: SeatView[];
      layout: import("@/components/seats/venue/venue-layout").LayoutBinding;
      quota: QuotaView;
      /** 예매용 본인인증 세션이 유효하면 "verified". 아니면 희망 좌석 선택만 가능하고 확보 전에 인증으로 보낸다. */
      identity: "verified" | { required: "missing" | "lookup-only" | "other-browser" };
      testData: boolean;
    }
  /** 실제 좌석 선택에는 이 브라우저의 유효한 예매용(BOOKING) 본인인증 세션이 필요하다(D-004). */
  | { kind: "identity-required"; sessionId: string; reason: "missing" | "lookup-only" | "other-browser" }
  | { kind: "dev-fixture"; sessionId: string; sessionStartsAt: string; seats: SeatView[]; quota: QuotaView };

/** [DEV] 점유 응답 미리보기 선택값. "auto"는 개발용 좌석 상태 그대로 판단한다. */
export const HOLD_SIMULATIONS = ["auto", "seat-taken", "limit", "active-order", "identity-time"] as const;
export type HoldSimulation = (typeof HOLD_SIMULATIONS)[number];

/** POST /orders 응답을 화면용으로 줄인 형태. 성공 여부는 서버가 정한다. */
export type HoldSeatsResult =
  | { ok: true; holdId: string }
  | { ok: false; code: "SEAT_UNAVAILABLE"; unavailableSeatIds: string[] }
  | { ok: false; code: "PURCHASE_LIMIT_EXCEEDED"; remaining: number }
  | { ok: false; code: "ACTIVE_ORDER_EXISTS"; activeOrderId: string | null }
  | { ok: false; code: "IDENTITY_SESSION_TIME_INSUFFICIENT" }
  | { ok: false; code: "IDENTITY_SESSION_REQUIRED" }
  | { ok: false; code: "SALES_NOT_OPEN" }
  | { ok: false; code: "ORDER_CREATION_LIMITED"; retryAfterSec: number | null }
  | { ok: false; code: "BUSY" }
  | { ok: false; code: "NETWORK" }
  | { ok: false; code: "INVALID_REQUEST" }
  | { ok: false; code: "NOT_AVAILABLE" };

/** seatKey: 배치도 좌석 키(seats.svg_seat_id) — 읽기 전용 배치도 강조용. 없으면 배치도를 그리지 않는다. */
export type HoldItemView = { sessionSeatId: string; label: string; price: number; seatKey?: string };
