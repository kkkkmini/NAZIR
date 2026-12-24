/** Launch discount policy. Pure calculation only; callers must use a trusted server clock
 * and persist the selected benefit and charged amounts atomically with the order.
 */
export const EARLY_BIRD_START = Date.parse("2026-12-25T14:00:00+09:00");
export const EARLY_BIRD_END = Date.parse("2026-12-28T00:00:00+09:00");
export const REGULAR_PRICE = 40_000;
export const EARLY_BIRD_PRICE = 20_000;
export const SPECIAL_PRICE = 25_000;
export const SPECIAL_DISCOUNTS = ["HANDONG", "NAME_NA", "PARTNER_CHURCH"] as const;
export type SpecialDiscount = typeof SPECIAL_DISCOUNTS[number];
export type DiscountKind = "NONE" | "EARLY_BIRD" | "GROUP" | SpecialDiscount;
export const PARTNER_CHURCHES = ["큰나무교회", "홍은교회", "포항 보배로운 예수교회", "포항 주님의 교회", "대구 동도교회", "광주 생명수교회"] as const;
export const DISCOUNT_INFO = {
  HANDONG: { label: "한동대학교 할인", eligibility: "한동대학교 재학생 및 졸업생", evidence: "재학생: 학생증 또는 재학증명서 / 졸업생: Hisnet 학적 상태 화면 또는 졸업장 사진" },
  NAME_NA: { label: "이름 할인", eligibility: "성 또는 이름에 ‘나’가 포함된 관람객", evidence: "해당 관람객의 신분증 또는 학생증" },
  PARTNER_CHURCH: { label: "협력 교회 할인", eligibility: "지정 협력 교회 교인", evidence: "해당 교회 주보" },
} as const;
export function isEarlyBird(nowMs: number): boolean {
  return nowMs >= EARLY_BIRD_START && nowMs < EARLY_BIRD_END;
}
export function quoteLaunchDiscount(input: {
  nowMs: number;
  seatCount: number;
  requested?: SpecialDiscount | null;
  evidenceAcknowledged?: boolean;
}) {
  const { nowMs, seatCount, requested, evidenceAcknowledged } = input;
  if (!Number.isFinite(nowMs) || !Number.isInteger(seatCount) || seatCount < 1 || seatCount > 10) throw new RangeError("Invalid discount quote input");
  if (requested != null && !SPECIAL_DISCOUNTS.includes(requested)) throw new RangeError("Invalid discount selection");
  let kind: DiscountKind = "NONE";
  let unitPrice = REGULAR_PRICE;
  if (isEarlyBird(nowMs)) { kind = "EARLY_BIRD"; unitPrice = EARLY_BIRD_PRICE; }
  else if (seatCount >= 4) { kind = "GROUP"; unitPrice = SPECIAL_PRICE; }
  else if (requested) {
    if (!evidenceAcknowledged) throw new RangeError("Discount evidence acknowledgement required");
    kind = requested; unitPrice = SPECIAL_PRICE;
  }
  return { kind, unitPrice, seatCount, regularTotal: REGULAR_PRICE * seatCount, totalAmount: unitPrice * seatCount, discountAmount: (REGULAR_PRICE - unitPrice) * seatCount };
}
