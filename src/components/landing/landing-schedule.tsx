import { connection } from "next/server";
import { EARLY_BIRD_END_LABEL, isEarlyBird } from "@/shared/launch-discounts";
import { cache } from "react";
import { formatWon, timeFmt, weekdayFmt } from "@/components/booking/format";
import { STATE_LABEL } from "@/components/booking/session-labels";
import { getBookingSessions } from "@/server/booking/get-booking-sessions";
import type { BookingSessionsResult } from "@/server/booking/session-types";

/**
 * A1 공연 일정·가격·판매 상태 — 서버(공개 카탈로그) 값만 표시한다(R-E).
 * - 회차·판매 상태: getBookingSessions(A3-1과 같은 출처). 가격: 공개 가격표(priceTable).
 * - 카탈로그가 연결되지 않았으면(운영 미오픈) 아무 회차도 지어내지 않고 "추후 공개"로 둔다.
 * - local/test [DEV] 가짜 회차는 랜딩에 표시하지 않는다(예매 버튼의 DEV 링크로만 들어간다).
 */
export const loadLandingSessions = cache(async (): Promise<BookingSessionsResult | null> => {
  try {
    return await getBookingSessions();
  } catch {
    return null;
  }
});

const dayFmt = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "numeric", day: "numeric" });
const shortDayFmt = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric" });

export function priceText(prices: number[] | undefined): string | null {
  if (!prices || prices.length === 0) return null;
  return prices.length === 1 ? `전석 ${formatWon(prices[0])}` : `${formatWon(prices[0])} ~ ${formatWon(prices[prices.length - 1])}`;
}

export const landingEarlyBird = cache(async () => {
  await connection();
  return isEarlyBird(Date.now());
});

export const LANDING_PRICE_LABEL = "25,000~40,000원";

export async function LandingPrice() {
  return (await landingEarlyBird()) ? <span className="flex flex-col items-start gap-1"><span className="text-xs font-semibold tracking-[0.18em] text-[#94743b]">EARLY BIRD · 얼리버드</span><span className="flex items-baseline gap-3"><span className="text-3xl font-bold">20,000원</span><span className="text-sm font-normal text-char-3 line-through">40,000원</span></span><span className="text-xs font-normal text-char-2">12.25 14:00 — {EARLY_BIRD_END_LABEL}</span></span> : <span>{LANDING_PRICE_LABEL}</span>;
}

export async function LandingSchedule() {
  const r = await loadLandingSessions();
  if (!r || r.kind !== "live" || r.sessions.length === 0) {
    return <p className="text-[0.9375rem] leading-relaxed text-char-3" data-schedule="pending">공연 회차는 예매 오픈 일정과 함께 안내합니다.</p>;
  }
  const byDay = new Map<string, typeof r.sessions>();
  for (const session of [...r.sessions].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))) {
    const day = dayFmt.format(new Date(session.startsAt));
    byDay.set(day, [...(byDay.get(day) ?? []), session]);
  }
  return (
    <div data-schedule="live">
      <ul className="divide-y divide-rule border-t border-rule sm:grid sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        {[...byDay.entries()].map(([day, list]) => {
          const date = new Date(list[0].startsAt);
          const weekday = weekdayFmt.format(date);
          return (
            <li key={day} className="grid grid-cols-[minmax(3.75rem,auto)_minmax(0,1fr)] items-baseline gap-x-5 py-3.5 sm:block sm:px-4 sm:py-5 sm:first:pl-0 lg:px-7">
              <p aria-label={day + " " + weekday} className="flex items-baseline gap-1.5 whitespace-nowrap text-sm font-semibold text-char-2">
                <span className="text-lg font-bold tracking-tight tabular-nums sm:text-xl">{shortDayFmt.format(date).replace("/", ".")}</span>
                <span>{weekday}</span>
              </p>
              <ul className="flex flex-wrap items-baseline gap-x-4 gap-y-2 sm:mt-2 lg:gap-x-7">
                {list.map((session) => (
                  <li key={session.id} data-session-state={session.state} className="flex flex-col">
                    <time dateTime={session.startsAt} className="text-xl leading-none font-bold tracking-tight tabular-nums text-char lg:text-[1.75rem]">
                      {timeFmt.format(new Date(session.startsAt))}
                    </time>
                    {!session.sellable && <span className="mt-1 text-xs font-medium text-char-3">{STATE_LABEL[session.state]}</span>}
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
