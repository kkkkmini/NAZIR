/**
 * 예매 시작 CTA (A1, A안 화이트 미니멀).
 *
 * 비활성 예매 버튼. 판매 상태는 서버가 계산한 값(booking-entry.tsx)으로만 정하고 여기서 추정하지 않는다
 * (docs/design/01_IA.md R-E). 주 버튼은 차콜, 강조색은 쓰지 않는다.
 */
export const BOOKING_NOTICE = "좌석 확보 전 휴대전화 본인인증이 필요합니다. 회원 가입 없이 예매할 수 있습니다.";

export const bookingButtonClass = (size: "lg" | "sm") =>
  "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-[0.25rem] font-semibold transition-colors " +
  (size === "lg" ? "min-h-[3.25rem] px-8 text-base" : "min-h-11 px-5 text-sm");

export function BookingCta({ size = "lg", label = "예매 오픈 준비 중", state = "not-connected" }: { size?: "lg" | "sm"; label?: string; state?: "not-connected" | "not-sellable" }) {
  return (
    <button
      type="button"
      disabled
      data-booking-state={state}
      className={bookingButtonClass(size) + " cursor-not-allowed border border-rule bg-wash text-char-3"}
    >
      {label}
    </button>
  );
}
