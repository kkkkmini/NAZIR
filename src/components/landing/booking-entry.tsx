import Link from "next/link";
import { connection } from "next/server";
import { ChevronRightIcon } from "@/components/site/icons";
import { devPreviewEnabled } from "@/server/dev/dev-preview";
import type { BookingSessionView } from "@/server/booking/session-types";
import { BookingCta, bookingButtonClass } from "./booking-cta";
import { loadLandingSessions, priceText } from "./landing-schedule";
import { nazir } from "@/content/nazir";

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
        <Link href="/booking" data-booking-state="on-sale" className={bookingButtonClass(size) + " bg-btn text-white hover:bg-btn-hover"}>
          예매하기
          <ChevronRightIcon className="h-4 w-4" />
          {r.testData && <span className="ml-1 rounded-sm bg-white/15 px-1.5 py-0.5 text-[0.6rem] font-semibold tracking-wider">TEST</span>}
        </Link>
      );
    }
    return <BookingCta size={size} label={closedLabel(r.sessions)} state="not-sellable" />;
  }
  if (r?.kind === "dev-fixture" && devPreviewEnabled()) {
    return (
      <Link href="/booking" data-booking-state="dev-preview" className={bookingButtonClass(size) + " bg-btn text-white hover:bg-btn-hover"}>
        예매하기
        <ChevronRightIcon className="h-4 w-4" />
        <span className="ml-1 rounded-sm bg-white/15 px-1.5 py-0.5 text-[0.6rem] font-semibold tracking-wider">DEV</span>
      </Link>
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
  const price = r.kind === "live" ? priceText(r.prices) : null;
  return (
    <Link href="/booking" data-booking-state={r.kind === "live" ? "on-sale" : "dev-preview"} data-floating-booking
      className="flex min-h-[3.75rem] w-full items-center gap-3 rounded-lg bg-[#171717] px-4 py-2.5 text-white shadow-[0_6px_22px_#00000029] transition-colors hover:bg-[#292929] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-char sm:px-5">
      <span className="min-w-0 flex-1">
        <span className="block text-[0.6875rem] leading-tight text-white/70 sm:text-xs">{nazir.period ?? nazir.title}</span>
        <span className="mt-1 block text-sm font-semibold leading-tight tabular-nums sm:text-base">{price ?? nazir.title}</span>
      </span>
      <span aria-hidden="true" className="h-8 w-px shrink-0 bg-white/25"/>
      <span className="flex shrink-0 items-center gap-1.5 text-sm font-semibold sm:text-[0.9375rem]">예매하기<ChevronRightIcon className="size-4"/>{(r.kind==="dev-fixture"||r.testData)&&<span className="text-[0.5625rem] font-medium text-white/75">{r.kind==="dev-fixture"?"DEV":"TEST"}</span>}</span>
    </Link>
  );
}
