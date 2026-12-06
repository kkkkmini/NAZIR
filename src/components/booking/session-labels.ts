import type { SessionState } from "@/server/booking/session-types";

/** 회차 판매 표시 상태 이름(서버 계산 상태를 그대로 옮긴다). A1 랜딩·A3-1 공용. */
export const STATE_LABEL: Record<SessionState, string> = {
  ON_SALE: "예매 가능",
  TEMPORARILY_UNAVAILABLE: "일시 품절",
  SOLD_OUT: "매진",
  PREPARING: "준비 중",
  UNAVAILABLE: "판매 불가",
  UPCOMING: "판매 예정",
  PAUSED: "판매 일시 중지",
  CLOSED: "판매 종료",
  CANCELED: "공연 취소",
};
