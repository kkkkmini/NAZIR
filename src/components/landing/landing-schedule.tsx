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
    return <p className="text-[0.9375rem] leading-relaxed text-char-3" data-schedule="pending">회차와 가격은 예매 오픈 일정과 함께 안내합니다.</p>;
  }
  const byDay = new Map<string, typeof r.sessions>();
  for (const s of [...r.sessions].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))) {
    const k = dayFmt.format(new Date(s.startsAt));
    byDay.set(k, [...(byDay.get(k) ?? []), s]);
  }
  const price = priceText(r.prices);
  return (
    <div className="flex flex-col gap-5" data-schedule="live">
      <ul className="border-t border-rule">
        {[...byDay.entries()].map(([day, list]) => {
          const d = new Date(list[0].startsAt);
          return (
            <li key={day} className="grid grid-cols-[6.5rem_1fr] items-baseline gap-3 border-b border-rule py-3 md:grid-cols-[8rem_1fr]">
              <span className="text-[0.9375rem] font-semibold tabular-nums text-char">
                {day.replace(/\.$/, "")} ({weekdayFmt.format(d)})
              </span>
              <span className="flex flex-wrap gap-x-5 gap-y-1">
                {list.map((s) => (
                  <span key={s.id} className="text-[0.9375rem] tabular-nums text-char" data-session-state={s.state}>
                    {timeFmt.format(new Date(s.startsAt))}
                    <span className={"ml-1.5 text-[0.8125rem] " + (s.sellable ? "font-semibold text-char" : "text-char-3")}>{STATE_LABEL[s.state]}</span>
                  </span>
                ))}
              </span>
            </li>
          );
        })}
      </ul>
      <dl className="grid grid-cols-[6.5rem_1fr] gap-3 text-[0.9375rem] md:grid-cols-[8rem_1fr]">
        <dt className="text-char-3">가격</dt>
        <dd className="text-char" data-price>
          {price ?? "추후 공개"}
          {price && <span className="ml-1.5 text-[0.8125rem] text-char-3">예매 수수료 없음</span>}
        </dd>
      </dl>
    </div>
  );
}
