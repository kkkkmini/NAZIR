import { BookingDialog } from "./booking-dialog";
import { connection } from "next/server";
import { devPreviewEnabled } from "@/server/dev/dev-preview";
import type { BookingSessionView } from "@/server/booking/session-types";
import { BookingCta } from "./booking-cta";
import { landingEarlyBird, loadLandingSessions, LANDING_PRICE_LABEL } from "./landing-schedule";
import { nazir } from "@/content/nazir";
import { EARLY_BIRD_END_LABEL } from "@/shared/launch-discounts";

/**
 * A1 예매 시작 진입점 — 서버가 계산한 회차 판매 상태(R-E)로만 정한다.
 * - 판매 가능한 회차가 하나라도 있으면 "예매하기"(A3-1 /booking). 테스트 DB면 [TEST] 표시.
 * - 연결됐지만 판매 가능 회차가 없으면 서버 상태를 요약한 비활성 버튼(판매 예정·매진·판매 종료 등).
 * - 카탈로그 미연결: 비활성 "예매 오픈 준비 중". local/test 가짜 회차 모드에서만 [DEV] 링크.
 * 요청 시점에 판단하므로 반드시 <Suspense fallback={<BookingCta …/>}> 안에서 렌더한다.
 */
export async function BookingEntry({ size = "lg" }: { size?: "lg" | "sm" }) {
  await connection();
  const r = await loadLandingSessions();
  if (r?.kind === "live" && r.sessions.length > 0) {
    if (r.sessions.some((s) => s.sellable)) {
      return (
        <BookingDialog sessions={r.sessions} size={size} dev={false} testData={r.testData} earlyBird={await landingEarlyBird()} />
      );
    }
    return <BookingCta size={size} label={closedLabel(r.sessions)} state="not-sellable" />;
  }
  if (r?.kind === "dev-fixture" && devPreviewEnabled()) {
    return (
      <BookingDialog sessions={r.sessions} size={size} dev />
    );
  }
  return <BookingCta size={size} label={size === "sm" ? "예매 준비 중" : undefined} />;
}

/** 판매 가능 회차가 없을 때의 요약 — 서버 상태를 옮길 뿐 판매 여부를 추측하지 않는다. */
function closedLabel(sessions: BookingSessionView[]): string {
  const states = new Set(sessions.map((s) => s.state));
  if (states.has("UPCOMING")) return "예매 오픈 예정";
  if (states.has("TEMPORARILY_UNAVAILABLE")) return "일시 품절";
  if ([...states].every((s) => s === "SOLD_OUT")) return "전 회차 매진";
  if (states.has("PAUSED")) return "판매 일시 중지";
  if ([...states].every((s) => s === "CLOSED" || s === "CANCELED")) return "판매 종료";
  return "현재 예매할 수 있는 회차가 없습니다";
}

/** Single interactive ticket-shaped shortcut. Prices and availability come from the same catalog as the hero. */
export async function FloatingBookingEntry() {
  await connection();
  const r = await loadLandingSessions();
  if (r?.kind !== "live" && !(r?.kind === "dev-fixture" && devPreviewEnabled())) return null;
  const sellable = r.sessions.some(s => s.sellable);
  if (!sellable) return null;
  const price = r.kind === "live" ? (await landingEarlyBird() ? "얼리버드 20,000원" : LANDING_PRICE_LABEL) : null;
  return (
    <BookingDialog sessions={r.sessions} size="sm" dev={r.kind === "dev-fixture"} testData={r.kind === "live" && r.testData} floatingPrice={price ?? nazir.title} floatingPeriod={price === "얼리버드 20,000원" ? `${EARLY_BIRD_END_LABEL}까지` : nazir.period ?? nazir.title} />
  );
}
