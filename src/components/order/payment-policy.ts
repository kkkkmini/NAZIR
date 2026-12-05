/**
 * Plan A Phase 1 결제수단 정책(사용자 승인 2026-12-05, 정정 2026-12-05). 화면에 보이는 순서이기도 하다.
 * 목표 4종: 토스페이 · 카카오페이 · 신용·체크카드 · 퀵계좌이체(= 실시간 계좌이체, 토스 결제창 method "TRANSFER").
 * 네이버페이·PAYCO·가상계좌 등은 제외.
 * 화면은 "이 정책 ∩ 서버가 지금 허용한 수단(GET /payment-methods)"만 보여 주고 결제창 선택도 그 안에서만 받는다.
 * 퀵계좌이체(TRANSFER)는 서버 결제 계약(start·confirm·허용 목록)에 아직 없어 활성화하지 않는다(F 의존).
 * 서버가 다시 검증한다: 결제 시작(method-policy)과 승인 확정(state-machine methodAllowed).
 */
export const PHASE1_TARGET = ["TOSSPAY", "KAKAOPAY", "CARD", "TRANSFER"] as const;
export const PHASE1_LABEL: Record<(typeof PHASE1_TARGET)[number], string> = {
  TOSSPAY: "토스페이",
  KAKAOPAY: "카카오페이",
  CARD: "신용·체크카드",
  TRANSFER: "퀵계좌이체",
};

export function phase1Enabled<T extends { id: string }>(serverMethods: readonly T[]): T[] {
  const byId = new Map(serverMethods.map((m) => [m.id, m]));
  return PHASE1_TARGET.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
}
