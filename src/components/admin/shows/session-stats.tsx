"use client";

import type { CatalogSession } from "../api/types";
import { percent } from "../model/format";

/** 매진 임박 표시 기준(검토용 제안값, 운영 승인 전 — Track B: '잔여 10석 이하'는 미승인 검토 기준). 자동 개방과 무관하다. */
export const SOLDOUT_SOON_THRESHOLD = 10;
export const SOLDOUT_SOON_NOTE = `‘매진 임박’은 잔여 ${SOLDOUT_SOON_THRESHOLD}석 이하인 회차에 붙는 표시입니다(검토용 제안 기준, 운영 승인 전). 예비 사석 개방은 자동으로 일어나지 않습니다.`;

export function sessionHot(s: CatalogSession): boolean {
  return s.seats.available > 0 && s.seats.available <= SOLDOUT_SOON_THRESHOLD;
}

/** 판매 진행 막대: 판매 완료 + 결제 진행 중(점유) / 판매 대상(전체 − 차단). */
export function SessionMeter({ s, compact }: { s: CatalogSession; compact?: boolean }) {
  const base = Math.max(1, s.seats.total - s.seats.blocked);
  const sold = (s.seats.sold / base) * 100;
  const held = (s.seats.held / base) * 100;
  const rate = percent(s.seats.sold, s.seats.total - s.seats.blocked);
  return (
    <div>
      <div className="adm-meter" role="img" aria-label={`판매 ${s.seats.sold}석, 점유 ${s.seats.held}석, 잔여 ${s.seats.available}석${rate === null ? "" : `, 예매율 ${rate}%`}`}>
        <span data-k="sold" style={{ width: `${sold}%` }} />
        <span data-k="held" style={{ width: `${held}%` }} />
      </div>
      {!compact && (
        <div className="adm-meter-legend">
          <span>
            판매 <b>{s.seats.sold}</b>
          </span>
          <span>
            점유 <b>{s.seats.held}</b>
          </span>
          <span>
            잔여 <b>{s.seats.available}</b>
          </span>
          <span>
            차단·사석 <b>{s.seats.blocked}</b>
          </span>
        </div>
      )}
    </div>
  );
}
