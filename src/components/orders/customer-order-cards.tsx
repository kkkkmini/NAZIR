import Image from "next/image";
import Link from "next/link";
import { fullFmt, formatWon } from "@/components/booking/format";
import { nazir } from "@/content/nazir";
import { transferStatusLabel } from "@/components/order/transfer-status-label";
import type { OrderListItem, OrderListView } from "@/server/orders/order-list-types";
import { allOrderTicketsVoid, bookingTab, bookingListHref, bookingDetailHref, bookingTicketHref, bookingRefundHref, canShowRefundAction, displayTickets, orderSeatSummary, selectBookingTab, type BookingTab, type CustomerOrderFilter } from "./customer-order-model";

const tabs: {id:BookingTab;label:string}[]=[{id:"confirmed",label:"관람 예정"},{id:"active",label:"진행 중"},{id:"history",label:"지난 예매"}];
const primary="inline-flex min-h-12 items-center justify-center rounded-[0.25rem] bg-btn px-4 text-sm font-semibold text-white hover:bg-btn-hover";
const secondary="inline-flex min-h-11 items-center justify-center rounded-[0.25rem] border border-rule px-4 text-sm font-medium text-char hover:bg-wash";

export function CustomerOrderCards({view,filter,dev,refundEnabled=false}:{view:OrderListView;filter:CustomerOrderFilter;dev:boolean;refundEnabled?:boolean}) {
  const now=Date.parse(view.serverNow), page=view.page??1;
  const selected=selectBookingTab(filter,view.items,now);
  const matches=view.items.filter(o=>bookingTab(o,now)===selected);
  const ordered=[...matches].sort((a,b)=>selected==="confirmed"?Date.parse(a.session.startsAt)-Date.parse(b.session.startsAt):Date.parse(b.createdAt)-Date.parse(a.createdAt));
  const ctx={filter:selected,page:String(page)};
  const label=tabs.find(t=>t.id===selected)?.label;
  return <div className="grid gap-5">
    <p className="text-xs text-char-3">{view.viewer.displayName?<><span className="font-semibold text-char">{view.viewer.displayName}</span>님의 예매 · </>:null}카카오 계정으로 확인한 예매</p>
    <nav aria-label="예매 상태별 보기" className="grid grid-cols-3 border-b border-rule">
      {tabs.map(t=><Link key={t.id} href={bookingListHref({filter:t.id},dev)} aria-current={selected===t.id?"page":undefined} className={"flex min-h-12 items-center justify-center border-b-2 px-1 text-sm transition-colors "+(selected===t.id?"border-char font-bold text-char":"border-transparent text-char-3 hover:text-char")}>{t.label}</Link>)}
    </nav>
    <div className="flex items-center justify-between text-xs font-medium text-char-3"><span>{label}</span><span>{matches.length}건{view.hasMore||page>1?" (현재 페이지)":""}</span></div>
    {ordered.length?<ul className="grid gap-3">{ordered.map(o=><li key={o.orderId}><CustomerOrderCard order={o} dev={dev} context={ctx} canRefund={!dev&&refundEnabled&&canShowRefundAction(o,now)}/></li>)}</ul>:<div className="grid justify-items-center gap-3 py-12 text-center">
      <p className="font-semibold">{!view.items.length&&page===1&&!view.hasMore?"예매 내역이 없어요":"이 페이지에 해당하는 예매가 없어요"}</p>
      <p className="text-sm text-char-2">{view.hasMore||page>1?"다른 페이지에도 예매가 있을 수 있습니다.":!view.items.length?"예매할 때 사용한 카카오 계정인지 확인해 주세요.":"다른 탭에서 예매 내역을 확인해 주세요."}</p>
      {!view.items.length&&page===1&&!view.hasMore&&<Link href="/" className={secondary}>공연 보러 가기</Link>}
    </div>}
    {(view.hasMore||page>1)&&<nav aria-label="예매 목록 페이지" className="flex items-center justify-center gap-4 text-sm">{page>1&&<Link className={secondary} href={bookingListHref({filter:selected,page:String(page-1)},dev)}>이전</Link>}<span>{page} 페이지</span>{view.hasMore&&<Link className={secondary} href={bookingListHref({filter:selected,page:String(page+1)},dev)}>더 보기</Link>}</nav>}
    <Link href="/policies/support" className="w-fit py-2 text-sm font-medium text-char-3 hover:text-char">예매 관련 문의 <span aria-hidden>›</span></Link>
  </div>;
}

function CustomerOrderCard({order,dev,context,canRefund}:{order:OrderListItem;dev:boolean;canRefund:boolean;context:{filter:BookingTab;page:string}}) {
  const href=bookingDetailHref(order.orderId,context);
  const manual=order.paymentMode==="MANUAL_TRANSFER", tickets=displayTickets(order.items), seats=orderSeatSummary(order);
  const voided=order.items.filter(i=>i.ticketStatus==="VOID"), used=tickets.filter(i=>i.ticketStatus==="USED").length;
  const canOpen=manual&&order.status==="PAID"&&tickets.length>0;
  const status=manual?(order.status==="PAID"&&allOrderTicketsVoid(order.items)?"예매 취소 · 환불 처리 중":transferStatusLabel(order)):({PENDING:"결제 대기",PAID:"예매 확정",CANCELED:"예매 취소",REFUNDED:"환불 완료",EXPIRED:"예매 기한 만료",PAYMENT_CONFIRMING:"결제 확인 중",PAYMENT_UNKNOWN:"결제 확인 중",REVIEW_REQUIRED:"운영팀 확인 중",UNFULFILLED:"발권되지 않음"})[order.status];
  const action=order.status==="PAID"?(allOrderTicketsVoid(order.items)?"취소·환불 내역":"예매 상세"):order.status==="REFUNDED"?"환불 내역 확인":order.status==="CANCELED"?"취소 내역 확인":order.status==="EXPIRED"?"만료 내역 확인":order.transferPhase==="DEPOSIT_OPEN"?"입금 안내 보기":order.transferPhase==="REPORT_ONLY"?"입금 신고 이어가기":"진행 상태 확인";
  return <article data-order-row={order.status} className="overflow-hidden rounded-lg border border-rule bg-paper p-4 sm:p-5">
    <div className="flex items-center gap-3.5">
      {nazir.posterUrl&&<div className="relative aspect-[1365/2048] w-[4rem] shrink-0 overflow-hidden rounded-sm bg-char sm:w-[4.75rem]"><Image src={nazir.posterUrl} alt="" fill sizes="76px" className="object-cover"/></div>}
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-char-2">{status}{dev&&" [DEV]"}</p>
        <h2 className="mt-1 break-keep text-lg font-bold tracking-tight">뮤지컬 〈{order.show.title}〉</h2>
        <p className="mt-1 text-sm font-semibold tabular-nums">{fullFmt.format(new Date(order.session.startsAt))}</p>
        {order.venueName&&<p className="mt-1 text-xs text-char-3">{order.venueName}</p>}
      </div>
    </div>
    <div className="mt-3 grid gap-2 border-t border-rule pt-3">
      <p className="break-words text-sm font-semibold">{seats.map(i=>i.label).join(" · ")||"표시할 유효 좌석 없음"}{seats.length>0&&<span className="ml-2 text-xs font-normal text-char-3">/ {seats.length}매</span>}</p>
      {voided.length>0&&<p className="text-xs leading-relaxed text-char-2">취소 {voided.length}매: {voided.map(i=>i.label).join(", ")} · 환불 송금 상태는 별도 확인</p>}
      {used>0&&<p className="text-xs text-char-2">사용 완료 {used}매 · 미사용 {tickets.length-used}매</p>}
      {order.transferPhase==="REPORTED"&&order.status==="PENDING"&&<p className="rounded-sm bg-wash px-3 py-2 text-xs leading-relaxed">입금 내역을 확인하고 있습니다. 다시 송금하지 마세요.</p>}
      {order.transferPhase==="DEPOSIT_OPEN"&&order.status==="PENDING"&&<p className="rounded-sm bg-wash px-3 py-2 text-xs leading-relaxed">입금 기한 내 {formatWon(order.totalAmount)}을 송금하고 입금완료를 신고해 주세요.</p>}
    </div>
    {canRefund?<div className="mt-3 grid grid-cols-2 gap-2">
      {canOpen&&<Link className={primary+" col-span-2"} href={bookingTicketHref(order.orderId,{...context,from:"list"})} prefetch={false}>모바일 티켓 보기</Link>}
      <Link className={secondary} href={href}>예매 상세</Link>
      <Link className={"inline-flex min-h-11 items-center justify-center rounded-[0.25rem] border border-red-800/30 px-4 text-sm font-medium text-red-800 hover:bg-red-50"} href={bookingRefundHref(order.orderId,context)} prefetch={false}>예매 취소 · 환불</Link>
    </div>:<div className={"mt-3 grid items-center gap-2 "+(canOpen?"grid-cols-[minmax(0,1fr)_auto]":"")}>
      {canOpen&&<Link className={primary} href={bookingTicketHref(order.orderId,{...context,from:"list"})} prefetch={false}>모바일 티켓 보기</Link>}
      <Link className={canOpen?"inline-flex min-h-11 items-center gap-1 whitespace-nowrap px-2 text-sm font-semibold text-char-2 hover:text-char":secondary} href={href}>{action}{canOpen&&<span aria-hidden>›</span>}</Link>
    </div>}
  </article>;
}
