import { CustomerLoading } from "@/components/site/customer-loading";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { getOrderDetail } from "@/server/orders/get-order-detail";
import { OrderPageHeader } from "@/components/orders/order-page-header";
import { MobileTicketPreview } from "@/components/orders/mobile-ticket-preview";
import { bookingDetailHref, bookingListHref, bookingTicketBackHref } from "@/components/orders/customer-order-model";
import { luminaArtHall } from "@/content/venue";
import { nazir } from "@/content/nazir";

export const metadata:Metadata={title:"모바일 티켓 · NAZIR",robots:{index:false,follow:false}};
const secondary="inline-flex min-h-11 items-center justify-center rounded-sm border border-rule px-4 text-sm font-medium text-char hover:bg-wash";
type Props=PageProps<"/orders/[orderId]/tickets">;

export default function Page(props:Props){
  return <div className="theme-a flex min-h-screen flex-1 flex-col bg-[#f5f5f3]"><Suspense fallback={<><OrderPageHeader title="모바일 티켓" backHref="/orders"/><CustomerLoading label="티켓을 불러오는 중"/></>}><Loader params={props.params} searchParams={props.searchParams}/></Suspense></div>;
}
async function Loader({params,searchParams}:{params:Props["params"];searchParams:Props["searchParams"]}){
  const [{orderId},context]=await Promise.all([params,searchParams]);
  const order=await getOrderDetail(orderId);
  const dev=order.kind==="dev-sample";
  const detail=bookingDetailHref(orderId,context), list=bookingListHref(context,dev);
  const valid=order.kind==="live"||dev;
  const backHref=valid?bookingTicketBackHref(orderId,context,dev):list;
  if(valid&&order.status==="PAID"&&order.paymentMode==="MANUAL_TRANSFER"&&order.confirmation){
    return <MobileTicketPreview startsAt={order.session.startsAt} runtimeMinutes={nazir.runtimeMinutes??110} venue={order.venueName??luminaArtHall.name} address={(luminaArtHall.address??"").replace(/^서울\s/,"서울특별시 ").replace(/,?\s*3층$/,"")} orderNumber={order.orderNumber} items={order.confirmation.items} originalItems={order.items} backHref={backHref} detailHref={detail} canceledCount={order.items.filter(i=>i.ticketStatus==="VOID").length}/>;
  }
  return <>
    <OrderPageHeader title="모바일 티켓" backHref={backHref} refresh/>
    <main className="mx-auto grid w-full max-w-[30rem] gap-5 px-4 py-5 sm:px-6 md:py-8">
      {!valid?<section className="grid gap-3 py-8"><h2 className="text-xl font-bold">모바일 티켓을 확인할 수 없습니다.</h2><p className="text-sm text-char-2">{order.kind==="identity-required"?"예매에 사용한 계정으로 로그인해 주세요.":"티켓을 찾을 수 없거나 조회할 수 없는 상태입니다."}</p><Link className={secondary} href={list}>내 예매 확인</Link></section>:
      <section className="grid gap-3 py-8"><h2 className="text-xl font-bold">확인 가능한 모바일 티켓이 없습니다.</h2><p className="text-sm text-char-2">예매 상세에서 최신 발권 및 취소 상태를 확인해 주세요.</p><Link href={detail} className={secondary}>예매 상세</Link><Link href={list} className={secondary}>내 예매</Link></section>}
    </main>
  </>;
}
