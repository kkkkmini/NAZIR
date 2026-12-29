/** Launch discount policy. Pure calculation only; callers must use a trusted server clock
 * and persist the selected benefit and charged amounts atomically with the order.
 */
// Pricing is enabled for final production QA before the separately controlled public sale opening.
export const EARLY_BIRD_START = Date.parse("2026-12-24T00:00:00+09:00");
const earlyBirdEndKst = "2026-12-29T00:00:00+09:00";
export const EARLY_BIRD_END = Date.parse(earlyBirdEndKst);
export const EARLY_BIRD_END_LABEL = "12.28 24:00";
export const REGULAR_PRICE = 40_000;
export const EARLY_BIRD_PRICE = 20_000;
export const SPECIAL_PRICE = 25_000;
export const SPECIAL_DISCOUNTS = ["NON_CAPITAL_REGION", "STUDENT", "HANDONG_ALUMNI", "YOUTH", "DISABILITY", "SENIOR", "NAME_NA", "PARTNER_CHURCH", "NAZIR_FAMILY"] as const;
export type SpecialDiscount = typeof SPECIAL_DISCOUNTS[number];
export type DiscountKind = "NONE" | "EARLY_BIRD" | "GROUP" | "HANDONG" | SpecialDiscount;
export const PARTNER_CHURCHES = ["큰나무교회", "홍은교회", "포항 보배로운 예수교회", "포항 주님의 교회", "대구 동도교회", "광주 생명수교회"] as const;
export const DISCOUNT_INFO = {
  NON_CAPITAL_REGION: { label: "수도권 외 지역권 할인", eligibility: "서울·경기·인천 외 지역 거주자 또는 근무자", evidence: "할인 대상자 본인의 거주지 또는 근무지가 기재된 신분증, 명함, 사원증 등" },
  STUDENT: { label: "대학생 할인", eligibility: "국내외 대학 재학생 및 휴학생", evidence: "학생증, 재학증명서 또는 휴학증명서" },
  HANDONG_ALUMNI: { label: "한동대 졸업생 할인", eligibility: "한동대학교 졸업생", evidence: "히즈넷 학적 변동 내역 캡처 또는 졸업장 사진" },
  YOUTH: { label: "유스 할인", eligibility: "2002년~2019년 출생자", evidence: "출생연도가 명시된 학생증, 청소년증, 재학증명서, 주민등록증, 건강보험증 등" },
  DISABILITY: { label: "장애인 할인", eligibility: "장애인 복지카드 소지자", evidence: "할인 대상자 본인의 실물 복지카드" },
  SENIOR: { label: "경로 할인", eligibility: "만 65세 이상", evidence: "할인 대상자 본인의 출생연도가 명시된 신분증" },
  // Historical orders keep their original discount label.
  HANDONG: { label: "한동대학교 할인", eligibility: "한동대학교 재학생 및 졸업생", evidence: "재학생: 학생증 또는 재학증명서 / 졸업생: Hisnet 학적 상태 화면 또는 졸업장 사진" },
  NAME_NA: { label: "이름 할인", eligibility: "성 또는 이름에 ‘나’가 포함된 관람객", evidence: "할인 대상자 본인의 신분증" },
  PARTNER_CHURCH: { label: "협력 교회 할인", eligibility: "나지르 협력 교회 교인", evidence: "해당 교회 주보" },
  NAZIR_FAMILY: { label: "나지르 가족 할인", eligibility: "나지르 팀원(배우 및 스태프)의 가족", evidence: "해당 나지르 팀원 성명 입력" },
} as const;
export function validFamilyMemberName(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 100 && !/[\u0000-\u001f\u007f]/u.test(value);
}
export function discountLabel(kind: DiscountKind | null | undefined): string {
  if (!kind || kind === "NONE") return "";
  if (kind === "EARLY_BIRD") return "얼리버드 할인";
  if (kind === "GROUP") return "다인 할인";
  return DISCOUNT_INFO[kind].label;
}
export function isEarlyBird(nowMs: number): boolean {
  return nowMs >= EARLY_BIRD_START && nowMs < EARLY_BIRD_END;
}
export function quoteLaunchDiscount(input: {
  nowMs: number;
  seatCount: number;
  requested?: SpecialDiscount | null;
  evidenceAcknowledged?: boolean;
  familyMemberName?: string | null;
}) {
  const { nowMs, seatCount, requested } = input;
  if (!Number.isFinite(nowMs) || !Number.isInteger(seatCount) || seatCount < 1 || seatCount > 10) throw new RangeError("Invalid discount quote input");
  if (requested != null && !SPECIAL_DISCOUNTS.includes(requested)) throw new RangeError("Invalid discount selection");
  let kind: DiscountKind = "NONE";
  let unitPrice = REGULAR_PRICE;
  if (isEarlyBird(nowMs)) { kind = "EARLY_BIRD"; unitPrice = EARLY_BIRD_PRICE; }
  else if (seatCount >= 4) { kind = "GROUP"; unitPrice = SPECIAL_PRICE; }
  else if (requested) {
    if (requested === "NAZIR_FAMILY" && !validFamilyMemberName(input.familyMemberName)) throw new RangeError("Family member name required");
    kind = requested; unitPrice = SPECIAL_PRICE;
  }
  return { kind, unitPrice, seatCount, regularTotal: REGULAR_PRICE * seatCount, totalAmount: unitPrice * seatCount, discountAmount: (REGULAR_PRICE - unitPrice) * seatCount };
}
