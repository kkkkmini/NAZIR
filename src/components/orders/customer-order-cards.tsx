import Image from "next/image";
import Link from "next/link";
import { formatWon, fullFmt, timeFmt } from "@/components/booking/format";
import { RefreshOrderView } from "./refresh-order-view";
import { transferStatusLabel } from "@/components/order/transfer-status-label";
import type { OrderListItem, OrderListView } from "@/server/orders/order-list-types";
import { allOrderTicketsVoid, customerOrderGroups, displayTickets, orderSeatSummary, ticketHref, type CustomerOrderFilter } from "./customer-order-model";

const filters: {id:CustomerOrderFilter;label:string}[]=[{id:"all",label:"전체"},{id:"confirmed",label:"예매 확정"},{id:"active",label:"진행 중"},{id:"refund",label:"취소·환불"},{id:"past",label:"지난 공연·만료"}];
const primary="inline-flex min-h-12 items-center justify-center rounded-[0.25rem] bg-btn px-4 text-sm font-semibold text-white hover:bg-btn-hover";
const secondary="inline-flex min-h-11 items-center justify-center rounded-[0.25rem] border border-rule px-4 text-sm font-medium text-char hover:bg-wash";

export function CustomerOrderCards({view,filter,dev}:{view:OrderListView;filter:CustomerOrderFilter;dev:boolean}) {
  const now=Date.parse(view.serverNow);
  const page=view.page??1;
  const url=(f:CustomerOrderFilter,p=page)=>`/orders?${new URLSearchParams({filter:f,page:String(p),...(dev?{preview:"list"}:{})}).toString()}`;
  const matches=view.items.filter(o=>customerOrderGroups(o,now).includes(filter));
  const priority=(o:OrderListItem)=>customerOrderGroups(o,now).includes("active")?0:customerOrderGroups(o,now).includes("confirmed")?1:2;
  const ordered=[...matches].sort((a,b)=>priority(a)-priority(b)||Date.parse(b.createdAt)-Date.parse(a.createdAt));
  return <div className="grid gap-5 md:gap-7">
    <nav aria-label="예매 상태별 보기" className="flex flex-wrap gap-2 border-b border-rule pb-3">
      {filters.map(f=><Link key={f.id} href={url(f.id)} aria-current={filter===f.id?"page":undefined} className={`inline-flex min-h-11 items-center rounded-sm border px-3 text-sm ${filter===f.id?"border-char bg-char font-semibold text-white":"border-rule text-char-2 hover:bg-wash"}`}>{f.label}</Link>)}
    </nav>
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-char-3"><p>현재 페이지 {matches.length}건 · 마지막 조회 {timeFmt.format(new Date(view.serverNow))}</p><RefreshOrderView/></div>
    {ordered.length?<ul className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">{ordered.map(o=><li key={o.orderId}><CustomerOrderCard order={o} dev={dev}/></li>)}</ul>:<div className="grid justify-items-center gap-3 border-y border-rule py-12 text-center"><p className="font-semibold">현재 페이지에 해당하는 예매가 없습니다.</p><p className="text-sm text-char-2">{view.hasMore||page>1?"다른 페이지에도 예매가 있을 수 있습니다.":"예매에 사용한 카카오 계정인지 확인해 주세요."}</p><Link href="/booking" className={secondary}>공연 예매하기</Link></div>}
    {(view.hasMore||page>1)&&<nav aria-label="예매 목록 페이지" className="flex items-center justify-center gap-4 text-sm">{page>1&&<Link className={secondary} href={url(filter,page-1)}>이전</Link>}<span>{page} 페이지</span>{view.hasMore&&<Link className={secondary} href={url(filter,page+1)}>더 보기</Link>}</nav>}
  </div>;
}

function CustomerOrderCard({order,dev}:{order:OrderListItem;dev:boolean}) {
  const href=`/orders/${encodeURIComponent(order.orderId)}`;
  const manual=order.paymentMode==="MANUAL_TRANSFER";
  const tickets=displayTickets(order.items);
  const seats=orderSeatSummary(order);
  const voided=order.items.filter(i=>i.ticketStatus==="VOID");
  const used=tickets.filter(i=>i.ticketStatus==="USED").length;
  const canOpen=manual&&order.status==="PAID"&&tickets.length>0;
  const status=manual?(order.status==="PAID"&&allOrderTicketsVoid(order.items)?"예매 취소 · 환불 처리 중":transferStatusLabel(order)):({PENDING:"결제 대기",PAID:"예매 확정",CANCELED:"예매 취소",REFUNDED:"환불 완료",EXPIRED:"예매 기한 만료",PAYMENT_CONFIRMING:"결제 확인 중",PAYMENT_UNKNOWN:"결제 확인 중",REVIEW_REQUIRED:"운영팀 확인 중",UNFULFILLED:"발권되지 않음"})[order.status];
  const action=order.status==="PAID"?"예매 상세":order.status==="REFUNDED"?"환불 내역 확인":order.status==="CANCELED"?"취소 내역 확인":order.status==="EXPIRED"?"만료 내역 확인":order.transferPhase==="DEPOSIT_OPEN"?"입금 안내 보기":order.transferPhase==="REPORT_ONLY"?"입금 신고 이어가기":"진행 상태 확인";
  return <article data-order-row={order.status} className="overflow-hidden rounded-lg border border-rule bg-paper">
    {canOpen&&<div className="flex items-center bg-[#151515] px-5 py-4">
      <Image src="/nazir/brand/title-light.webp" alt="뮤지컬 나지르" width={440} height={219} className="h-auto w-24 brightness-0 invert" />
    </div>}
    <div className="grid gap-3 p-4 md:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-bold">{status}{dev&&" [DEV]"}</p><span className="text-xs text-char-3">{order.status==="PAID"?`${seats.length}매`:`최초 ${seats.length}석`}</span></div>
      <p className="font-semibold">{order.show.title}</p>
      <p className="text-sm font-medium tabular-nums">{fullFmt.format(new Date(order.session.startsAt))}</p>
      {order.venueName&&<p className="text-xs text-char-2">{order.venueName}</p>}
      <p className="break-words text-sm">{seats.map(i=>i.label).join(" · ")||"표시할 유효 좌석 없음"}</p>
      {voided.length>0&&<p className="text-xs leading-relaxed text-char-2">취소 {voided.length}매: {voided.map(i=>i.label).join(", ")} · 환불 송금 상태는 별도 확인</p>}
      {used>0&&<p className="text-xs text-char-2">사용 완료 {used}매 · 미사용 {tickets.length-used}매</p>}
      {order.transferPhase==="REPORTED"&&order.status==="PENDING"&&<p className="bg-wash px-3 py-2 text-xs leading-relaxed">입금 내역을 확인하고 있습니다. 다시 송금하지 마세요.</p>}
      <div className="flex items-center justify-between gap-2 border-t border-rule pt-3"><span className="text-xs text-char-3">최초 주문 금액</span><strong className="text-base tabular-nums">{formatWon(order.totalAmount)}</strong></div>
      {order.orderNumber&&<p className="break-all text-xs text-char-3">예매 번호 {order.orderNumber}</p>}
      {canOpen&&<Link className={primary} href={ticketHref(order.orderId)} prefetch={false}>모바일 티켓 보기</Link>}
      <Link className={canOpen?secondary:primary} href={href}>{action}</Link>
    </div>
  </article>;
}
