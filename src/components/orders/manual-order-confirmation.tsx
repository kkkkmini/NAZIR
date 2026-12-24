import { refundLabel } from "./customer-order-model";
import Image from "next/image";
import Link from "next/link";
import { formatWon, fullFmt, timeFmt } from "@/components/booking/format";
import { OrderItemsTable } from "@/components/order/order-items-table";
import { OrderSeatMap } from "@/components/seats/order-seat-map";
import { nazir } from "@/content/nazir";
import { luminaArtHall } from "@/content/venue";
import { CopyAddress } from "./copy-address";
import { bookingTicketHref, displayTickets, type BookingReturn } from "./customer-order-model";
import type { OrderDetailView } from "@/server/orders/order-list-types";

function Row({label,children}:{label:string;children:React.ReactNode}){return <div className="flex items-start justify-between gap-4 py-1.5 text-sm"><dt className="shrink-0 text-char-3">{label}</dt><dd className="min-w-0 break-words text-right font-medium text-char">{children}</dd></div>}
export function OrderAccordion({title,children}:{title:string;children:React.ReactNode}){return <details className="group border-b border-rule"><summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 py-3 text-sm font-bold [&::-webkit-details-marker]:hidden">{title}<span aria-hidden className="text-lg font-normal text-char-3 group-open:hidden">+</span><span aria-hidden className="hidden text-lg font-normal text-char-3 group-open:inline">−</span></summary><div className="pb-5">{children}</div></details>}

export function ManualOrderConfirmation({order,context={},dev=false}:{order:OrderDetailView;context?:BookingReturn;dev?:boolean}){
  const conf=order.confirmation, items=conf?.items??[], valid=displayTickets(items);
  const canceled=order.items.filter(i=>i.ticketStatus==="VOID"), partial=conf!=null&&(items.length!==order.items.length||conf.validTicketAmount!==order.totalAmount);
  const date=new Date(order.session.startsAt), admission=nazir.admissionMinutesBefore==null?null:new Date(date.getTime()-nazir.admissionMinutesBefore*60000), end=nazir.runtimeMinutes==null?null:new Date(date.getTime()+nazir.runtimeMinutes*60000);
  return <section aria-label="예매 확인서" data-confirmation className="grid">
    <div className="border-b border-rule pb-5">
      <div className="flex items-center gap-4">
        {nazir.posterUrl&&<div className="relative aspect-[1365/2048] w-[4.5rem] shrink-0 overflow-hidden rounded-sm bg-char"><Image src={nazir.posterUrl} alt="" fill sizes="72px" className="object-cover"/></div>}
        <div className="min-w-0"><p className="text-xs font-semibold text-char-2" data-status="PAID">{refundLabel(order) ?? "예매 확정"}{dev?" [DEV]":""}</p><h2 className="mt-1 text-xl font-bold tracking-tight">뮤지컬 〈{order.show.title}〉</h2><p className="mt-1 text-sm font-semibold tabular-nums">{fullFmt.format(date)}</p><p className="mt-1 text-xs text-char-3">{order.venueName??luminaArtHall.name}</p></div>
      </div>
      <dl className="mt-4"><Row label="좌석">{items.map(i=>i.label).join(" · ")||"유효 좌석 없음"}</Row><Row label="티켓">{valid.length}매</Row></dl>
      {!conf&&<p className="mt-2 text-xs text-char-2">현재 발권 정보를 확인할 수 없습니다. 다시 조회해 주세요.</p>}
      {valid.length>0&&<Link href={bookingTicketHref(order.orderId,context)} prefetch={false} className="mt-4 flex min-h-12 w-full items-center justify-center rounded-[0.25rem] bg-btn px-4 text-sm font-semibold text-white hover:bg-btn-hover">모바일 티켓 보기</Link>}
    </div>
    <section className="border-b border-rule py-4"><h3 className="mb-2 text-sm font-bold">예매 정보</h3><dl><Row label="예매 번호"><span data-order-number>{order.orderNumber}</span></Row><Row label="예매자">{order.customer?.name??order.customer?.nameMasked??"확인할 수 없음"}</Row><Row label="휴대전화">{order.customer?.phone ? order.customer.phone.replace(/^(01\d)(\d{3,4})(\d{4})$/, "$1-$2-$3") : order.customer ? "뒤 4자리 "+order.customer.phoneLast4 : "확인할 수 없음"}</Row></dl><div className="mt-2"><CopyAddress text={order.orderNumber} kind="order-number"/></div></section>
    <section className="border-b border-rule py-4"><h3 className="mb-2 text-sm font-bold">결제 정보</h3><dl><Row label="입금 확인">완료</Row><Row label="결제 수단">{order.payment?.methodLabel??"계좌이체"}</Row><Row label={partial?"원래 결제 금액":"총 결제 금액"}><strong data-total-amount>{formatWon(order.totalAmount)}</strong></Row>{partial&&<Row label="유효 티켓 금액"><span data-valid-amount>{formatWon(conf.validTicketAmount)}</span></Row>}{order.payment&&<Row label="입금 확인 일시">{fullFmt.format(new Date(order.payment.paidAt))}</Row>}</dl>{partial&&<p className="mt-2 text-xs text-char-3">유효 티켓 금액은 실제 환불 금액이 아닙니다.</p>}</section>
    <OrderAccordion title="좌석 상세 및 배치도">{items.length>0?<><OrderSeatMap items={items}/><OrderItemsTable items={items.map(i=>({sessionSeatId:i.seatId,label:i.label,price:i.price}))}/></>:<p className="text-sm text-char-3">유효한 티켓이 없습니다.</p>}{canceled.length>0&&<div className="mt-3 grid gap-1 text-sm"><p className="font-semibold">취소된 티켓 · {canceled.length}매</p>{canceled.map(i=><p key={i.seatId} className="text-char-3">{i.label} · 사용 불가</p>)}<p className="text-xs">티켓 취소와 실제 환불 송금은 별도입니다.</p></div>}</OrderAccordion>
    <OrderAccordion title="공연장 및 관람 안내"><dl><Row label="공연장">{order.venueName??luminaArtHall.name}</Row>{luminaArtHall.address&&<Row label="주소">{luminaArtHall.address}<CopyAddress text={luminaArtHall.address}/></Row>}{admission&&<Row label="객석 입장">{timeFmt.format(admission)}부터</Row>}{end&&<Row label="종료 예정">{timeFmt.format(end)}</Row>}{nazir.runningTime&&<Row label="관람 시간">{nazir.runningTime}</Row>}{nazir.ageRating&&<Row label="관람 연령">{nazir.ageRating}</Row>}</dl><ul className="mt-3 list-disc space-y-1 pl-4 text-sm text-char-2">{nazir.visitorNotes.map(n=><li key={n}>{n}</li>)}<li>모바일 입장 방법은 운영 안내가 확정되면 내 예매에서 안내합니다.</li></ul></OrderAccordion>
  </section>;
}
