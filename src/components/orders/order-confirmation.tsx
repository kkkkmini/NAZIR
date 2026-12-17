import Link from "next/link";
import { formatWon, timeFmt, weekdayFmt } from "@/components/booking/format";
import { OrderItemsTable } from "@/components/order/order-items-table";
import { OrderSeatMap } from "@/components/seats/order-seat-map";
import { nazir } from "@/content/nazir";
import { luminaArtHall } from "@/content/venue";
import { CopyAddress } from "./copy-address";
import { displayTickets, ticketHref } from "./customer-order-model";
import type { OrderDetailView } from "@/server/orders/order-list-types";

/**
 * A4-3 예매 확인서(PAID만, 서버 확정 주문만) — A안(화이트 미니멀). Track B VISITOR_AND_CONFIRMATION_COPY 템플릿.
 * - 입장권·현장 입장 수단이 아니다. QR을 만들지 않는다(Phase 1 실물 티켓 현장 수령).
 * - 개인정보 최소화: 서버가 가린 값만. 복호화 불가·삭제(null)면 "확인할 수 없음" — 지어내지 않는다.
 * - 좌석·금액: 실제 주문은 GET /orders/{id}/confirmation의 유효 티켓(ISSUED/USED)과 validTicketAmount.
 *   원래 주문 금액(totalAmount)과 다르면 둘 다 보여 준다(유효 금액은 환불 장부가 아니다).
 * - 입장(−30분)·종료 예정(+110분)은 확정 공연 정보로 계산한 안내 시각이다. 실제 진행에 따라 달라질 수 있다.
 * - 티켓 수령 절차·매표소 운영 시각은 제안 단계라 표시하지 않는다(승인 후 공개). 고객센터 연락처 미확정.
 */
const dateFmt = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "long", day: "numeric" });
const paidFmt = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
const MIN = 60_000;

export function OrderConfirmation({ order, dev }: { order: OrderDetailView; dev: boolean }) {
  const d = new Date(order.session.startsAt);
  const devTag = dev ? <span className="ml-1.5 text-[0.625rem] font-semibold text-char-3">[DEV]</span> : null;
  const conf = order.confirmation;
  const manual = order.paymentMode === "MANUAL_TRANSFER";
  const items = conf ? conf.items : manual ? [] : order.items;
  const validAmount = conf ? conf.validTicketAmount : order.totalAmount;
  const voided = order.items.filter(i=>i.ticketStatus==="VOID");
  const partial = conf !== undefined && conf !== null && (conf.items.length !== order.items.length || conf.validTicketAmount !== order.totalAmount);
  const admission = nazir.admissionMinutesBefore != null ? new Date(d.getTime() - nazir.admissionMinutesBefore * MIN) : null;
  const end = nazir.runtimeMinutes != null ? new Date(d.getTime() + nazir.runtimeMinutes * MIN) : null;
  const unknown = <span className="text-char-3">확인할 수 없음</span>;

  return (
    <section aria-labelledby="conf-title" className="flex flex-col gap-5 border-t-2 border-char pt-6 md:pt-8" data-confirmation>
      <div className="flex flex-col gap-1">
        <p className="flex items-center gap-2">
          <span className="inline-flex items-center rounded-[0.25rem] border border-char px-2 py-0.5 text-xs font-semibold text-char" data-conf-status="PAID">
            {manual ? "입금 확인 완료" : "결제 완료"}
          </span>
          <span className="text-xs text-char-3">예매가 확정되었습니다</span>
        </p>
        <h2 id="conf-title" className="pt-1 text-lg font-bold tracking-[-0.02em] text-char md:text-xl">
          예매 확인서{devTag}
        </h2>
        <p className="text-sm text-char-3">{manual ? "나지르 공연장에서 뵙겠습니다. 모바일 티켓의 입장 검증 기능은 준비 중입니다." : "입장권이 아닙니다. 실물 티켓은 공연 당일 현장에서 받습니다."}</p>
        {manual && displayTickets(conf?.items ?? []).length>0 && <Link href={ticketHref(order.orderId)} prefetch={false} className="mt-3 inline-flex min-h-12 items-center justify-center rounded-[0.25rem] bg-btn px-4 font-semibold text-white hover:bg-btn-hover">모바일 티켓 보기</Link>}
      </div>

      {/* 핵심 요약: 모바일에서 첫 화면에 공연·일시·좌석·예매 번호가 모두 보이도록 */}
      <div className="flex flex-col gap-3 border-y border-rule py-4" data-conf-summary>
        <p className="text-base font-bold text-char md:text-lg">뮤지컬 〈{order.show.title}〉</p>
        <p className="text-[1.0625rem] font-semibold text-char md:text-xl">
          {dateFmt.format(d)} ({weekdayFmt.format(d)}) <span className="tabular-nums">{timeFmt.format(d)}</span>
        </p>
        <p className="text-sm text-char-2">
          좌석 {items.length}석{items.length > 0 && <> · {items.map((i) => i.label).join(", ")}</>}
        </p>
        <div className="flex items-baseline justify-between gap-3 pt-1">
          <span className="text-xs text-char-3">예매 번호</span>
          <span className="text-lg font-bold tracking-[0.02em] tabular-nums text-char md:text-xl" data-order-number>
            {order.orderNumber}
          </span>
        </div>
      </div>

      <dl className="text-[0.9375rem]">
        {(admission || end) && (
          <Row label="입장·종료">
            <span className="tabular-nums" data-admission>
              {admission && <>객석 입장 {timeFmt.format(admission)}부터</>}
              {admission && end && " · "}
              {end && <>종료 예정 {timeFmt.format(end)}</>}
            </span>
            {nazir.runtimeMinutes != null && <span className="block text-sm font-normal text-char-2">공연 시간 약 {nazir.runtimeMinutes}분 (진행에 따라 달라질 수 있음)</span>}
          </Row>
        )}
        {nazir.ageRating && <Row label="관람 연령">{nazir.ageRating}</Row>}
        <Row label="공연장">
          {order.venueName ?? luminaArtHall.name}
          {luminaArtHall.address && (
            <span className="flex flex-wrap items-center gap-x-3 text-sm font-normal text-char-2">
              <span data-venue-address>{luminaArtHall.address}</span>
              <CopyAddress text={luminaArtHall.address} />
            </span>
          )}
        </Row>
        <Row label="예매자">
          {order.customer ? (order.customer.name ?? order.customer.nameMasked) : unknown}
          {devTag}
        </Row>
        <Row label="휴대전화" last>
          {order.customer ? <span className="tabular-nums">{order.customer.phone ? order.customer.phone.replace(/^(01\d)(\d{3,4})(\d{4})$/, "$1-$2-$3") : `뒤 4자리 ${order.customer.phoneLast4}`}</span> : unknown}
          {devTag}
        </Row>
      </dl>

      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-bold text-char">좌석 {items.length}석</h3>
        {items.length > 0 ? (
          <>
            <OrderSeatMap items={items} className="print:max-w-[20rem]" />
            <OrderItemsTable items={items.map((i) => ({ sessionSeatId: i.seatId, label: i.label, price: i.price }))} />
          </>
        ) : (
          <p className="border-y border-rule py-3 text-sm text-char-2" data-no-valid-tickets>
            {manual && !conf ? "현재 발권 정보를 확인할 수 없습니다. 다시 조회해 주세요." : "유효한 티켓이 없습니다."}
          </p>
        )}
      </div>

      <dl className="text-[0.9375rem]">
        {partial ? (
          <>
            <Row label="원래 결제 금액">
              <span className="tabular-nums" data-total-amount>
                {formatWon(order.totalAmount)}
              </span>
            </Row>
            <Row label="유효 티켓 금액">
              <span className="text-lg font-bold tabular-nums" data-valid-amount>
                {formatWon(validAmount)}
              </span>
            </Row>
          </>
        ) : (
          <Row label="총 결제 금액">
            <span className="text-lg font-bold tabular-nums" data-total-amount>
              {formatWon(order.totalAmount)}
            </span>
            {devTag}
          </Row>
        )}
        {order.payment && <Row label="결제수단">{order.payment.methodLabel}</Row>}
        <Row label="결제 완료" last>
          {order.payment ? <span className="tabular-nums">{paidFmt.format(new Date(order.payment.paidAt))}</span> : unknown}
        </Row>
      </dl>
      {manual && voided.length>0 && <section aria-label="취소 좌석" className="grid gap-2 rounded border border-rule p-4"><h3 className="text-sm font-bold">취소된 티켓 · {voided.length}매</h3>{voided.map(i=><div key={i.seatId} className="flex items-center justify-between gap-2 text-sm"><span className="text-char-3 line-through">{i.label}</span><span>사용 불가</span></div>)}<p className="text-xs text-char-2">티켓 취소와 실제 환불 송금은 별도입니다. 송금 상태는 현재 고객 문의를 통해 확인해 주세요.</p></section>}
      {partial && <p className="text-xs text-char-3">유효 티켓 금액은 실제 환불 금액이 아닙니다.</p>}
      {manual && <section className="grid gap-2 border-t border-rule pt-4"><h3 className="text-sm font-bold">취소 및 환불</h3><p className="text-sm text-char-2">온라인 취소·환불 신청 기능은 준비 중입니다. 필요한 경우 고객 문의 안내를 확인해 주세요.</p><Link href="/policies/support" className="inline-flex min-h-11 items-center justify-center rounded border border-rule px-4 text-sm font-medium hover:bg-wash">취소·환불 문의 안내</Link></section>}

      <div className="flex flex-col gap-2 bg-wash px-4 py-4 text-sm text-char-2" data-onsite-note>
        <p className="font-semibold text-char">관람 안내</p>
        <ul className="flex list-disc flex-col gap-1 pl-4">
          {nazir.visitorNotes.map((n) => (
            <li key={n}>{n}</li>
          ))}
          <li>{manual ? "모바일 입장 방법은 운영 안내가 확정되면 내 예매에서 안내합니다." : "티켓 수령 방법은 별도로 안내됩니다."}</li>
        </ul>
        <p className="flex flex-wrap gap-x-4 gap-y-1 pt-1">
          <Link href="/refund-policy" className="text-char underline underline-offset-4">
            취소·환불 안내
          </Link>
          <Link href="/policies/support" className="text-char underline underline-offset-4">
            고객 문의 안내
          </Link>
        </p>
      </div>
    </section>
  );
}

function Row({ label, children, last }: { label: string; children: React.ReactNode; last?: boolean }) {
  return (
    <div className={"grid grid-cols-[5.5rem_1fr] items-baseline gap-3 py-2.5 md:grid-cols-[7rem_1fr] " + (last ? "" : "border-b border-rule")}>
      <dt className="text-sm text-char-3">{label}</dt>
      <dd className="font-medium text-char">{children}</dd>
    </div>
  );
}
