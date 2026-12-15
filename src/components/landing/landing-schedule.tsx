import { cache } from "react";
import Link from "next/link";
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

export async function LandingPrice() {
  const catalog = await loadLandingSessions();
  return catalog?.kind === "live" && catalog.sessions.length > 0 ? priceText(catalog.prices) : null;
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
      <ul className="grid grid-cols-3 divide-x divide-rule">
        {[...byDay.entries()].map(([day, list]) => {
          const date = new Date(list[0].startsAt);
          const weekday = weekdayFmt.format(date);
          return (
            <li key={day} className="min-w-0 px-1.5 first:pl-0 last:pr-0 sm:px-3">
              <p aria-label={day + " " + weekday} className="mb-1 text-center text-xs font-medium tabular-nums text-char-2 sm:text-sm">
                {shortDayFmt.format(date).replace("/", ".")} ({weekday})
              </p>
              <ul className="grid">
                {list.map((session) => {
                  const time = timeFmt.format(new Date(session.startsAt));
                  return (
                    <li key={session.id} data-session-state={session.state}>
                      {session.sellable ? (
                        <Link href={`/booking/seats?session=${encodeURIComponent(session.id)}`} prefetch={false}
                          aria-label={`${day} ${weekday} ${time} 좌석 선택`}
                          className="group flex min-h-11 items-center justify-center gap-1 rounded-sm px-1 text-sm font-semibold tabular-nums text-char underline decoration-char/30 underline-offset-4 transition-colors hover:bg-wash hover:decoration-char focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-char sm:text-[0.9375rem]">
                          <time dateTime={session.startsAt}>{time}</time>
                          <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className="size-3 shrink-0 text-char-3 group-hover:text-char"><path d="m6 4 4 4-4 4" strokeLinecap="round" strokeLinejoin="round"/></svg>
                        </Link>
                      ) : (
                        <div aria-label={`${day} ${weekday} ${time} ${STATE_LABEL[session.state]}`} className="flex min-h-11 flex-col items-center justify-center px-1 text-char-3">
                          <time dateTime={session.startsAt} className="text-sm font-medium tabular-nums">{time}</time>
                          <span className="text-center text-[0.625rem] leading-tight sm:text-xs">{STATE_LABEL[session.state]}</span>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
