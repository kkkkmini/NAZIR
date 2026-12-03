/**
 * 판매·매출 집계 모양(제안 BE-08과 같은 필드). 실제 서버에는 아직 이 API가 없다 — 데모 어댑터만 제공한다.
 * 금액은 정확한 정수 문자열.
 */
export interface SalesInsights {
  asOf: string;
  paidOrders: number;
  soldSeats: number;
  grossAmount: string;
  refundedAmount: string;
  netAmount: string;
  /** 회차별 판매 대상(일반 판매석) 중 판매 비율 계산에 쓰는 좌석 수. */
  sessions: { sessionId: string; soldSeats: number; grossAmount: string }[];
}
