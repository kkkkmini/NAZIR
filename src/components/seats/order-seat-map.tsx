import { LUMINA_LAYOUT_VERSION, layoutFor } from "./venue/venue-layout";

/**
 * 주문·확인서용 읽기 전용 좌석 배치도(서버 컴포넌트, 추가 API 호출 없음).
 * - 좌석 위치는 공연장 배치도(venue-layout, 좌석 선택 화면과 같은 좌표·무대 범위)를 그대로 쓴다.
 * - 주문 응답의 seatKey(seats.svg_seat_id)로 확보 좌석만 진하게, 나머지는 연한 회색. 판매 상태는 쓰지 않는다.
 * - 칸에 좌석 번호를 쓰지 않는다(320px에서도 넘침 없음). 좌석명은 캡션·표에 글자로 제공한다.
 * - 열 수만큼 1fr 격자라 화면 폭에 맞게 줄어든다. 확대·클릭 없음.
 * - 한 좌석이라도 배치도에서 찾지 못하면 그리지 않는다(틀린 위치를 보여 주지 않음).
 */
export function OrderSeatMap({ items, className = "", selected = false }: { items: readonly { seatKey?: string; label: string }[]; className?: string; selected?: boolean }) {
  const label = selected ? "선택 좌석" : "확보 좌석";
  const layout = layoutFor(LUMINA_LAYOUT_VERSION)!;
  const keys = new Set(items.map((i) => i.seatKey).filter((k): k is string => Boolean(k)));
  if (items.length === 0 || keys.size !== items.length || ![...keys].every((k) => layout.seats.some((s) => s.key === k))) return null;
  const [c0, c1] = layout.cols;
  const [r0, r1] = layout.rows;
  const cols = c1 - c0 + 1;
  const labels = items.map((i) => i.label).join(", ");
  return (
    <figure className={"flex w-full max-w-[32rem] flex-col gap-2 " + className} data-order-seat-map>
      <div className="border border-rule px-2.5 py-3 sm:px-4 sm:py-4" role="img" aria-label={`공연장 좌석 배치도. ${label} ${items.length}석: ${labels}`}>
        <div className="grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap: "2px" }} aria-hidden>
          <div
            className="mb-2 flex h-5 items-center justify-center rounded-[2px] bg-char/80 text-[0.5625rem] font-semibold tracking-[0.3em] text-white"
            style={{ gridColumn: `${layout.stage.from - c0 + 1} / ${layout.stage.to - c0 + 2}`, gridRow: 1 }}
          >
            STAGE
          </div>
          {layout.seats.map((s) => {
            const on = keys.has(s.key);
            return (
              <span
                key={s.key}
                data-seat-key={s.key}
                data-on={on || undefined}
                className={"aspect-square rounded-[2px] " + (on ? "bg-char" : "bg-[#e6e6ea]")}
                style={{ gridColumn: s.col - c0 + 1, gridRow: s.gridRow - r0 + 2 }}
              />
            );
          })}
          <span style={{ gridColumn: 1, gridRow: r1 - r0 + 2 }} className="aspect-square" />
        </div>
      </div>
      <figcaption className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.75rem] text-char-3">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-[2px] bg-char" aria-hidden />
          {label}
        </span>
        <span>위치 안내용이며 실제 거리·비율과 다를 수 있습니다.</span>
      </figcaption>
    </figure>
  );
}
