import { CustomerLoading } from "@/components/site/customer-loading";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { getOrderDetail } from "@/server/orders/get-order-detail";
import { SiteHeader } from "@/components/site/site-header";
import { RefreshOrderView } from "@/components/orders/refresh-order-view";
import { MobileTicketPreview } from "@/components/orders/mobile-ticket-preview";
import { luminaArtHall } from "@/content/venue";

export const metadata:Metadata={title:"모바일 티켓 · NAZIR",robots:{index:false,follow:false}};
const secondary="inline-flex min-h-11 items-center justify-center rounded-sm border border-rule px-4 text-sm font-medium text-char hover:bg-wash";

export default function Page(props:PageProps<"/orders/[orderId]/tickets">){
  return <div className="theme-a flex flex-1 flex-col"><SiteHeader tone="light"/><main className="mx-auto grid w-full max-w-[30rem] gap-5 px-5 py-6 sm:px-8 md:py-10"><Suspense fallback={<CustomerLoading label="티켓을 불러오는 중"/>}><Loader params={props.params}/></Suspense></main></div>;
}
async function Loader({params}:{params:PageProps<"/orders/[orderId]/tickets">["params"]}){
  const {orderId}=await params;
  const order=await getOrderDetail(orderId);
  if(order.kind!=="live"&&order.kind!=="dev-sample")return <section className="grid gap-3 border-y border-rule py-8"><h1 className="text-xl font-bold">모바일 티켓을 확인할 수 없습니다.</h1><p className="text-sm text-char-2">{order.kind==="identity-required"?"예매에 사용한 계정으로 로그인해 주세요.":"티켓을 찾을 수 없거나 조회할 수 없는 상태입니다."}</p><Link className={secondary} href="/orders">내 예매 확인</Link></section>;
  const detail=`/orders/${encodeURIComponent(orderId)}`;
  if(order.status!=="PAID"||order.paymentMode!=="MANUAL_TRANSFER"||!order.confirmation)return <section className="grid gap-3 border-y border-rule py-8"><h1 className="text-xl font-bold">확인 가능한 모바일 티켓이 없습니다.</h1><p className="text-sm text-char-2">예매 상세에서 최신 발권 및 취소 상태를 확인해 주세요.</p><Link href={detail} className={secondary}>예매 상세</Link><Link href="/orders" className={secondary}>내 예매</Link></section>;
  return <>
    <div className="flex items-center justify-between gap-2"><Link href="/orders" className="text-sm text-char-2 underline underline-offset-4">‹ 내 예매</Link><RefreshOrderView/></div>
    <div className="text-center"><h1 className="text-2xl font-bold tracking-tight">모바일 티켓</h1><p className="mt-1 text-sm text-char-2">좌석별 티켓을 확인해 주세요.</p></div>
    <MobileTicketPreview showTitle={order.show.title} startsAt={order.session.startsAt} venue={order.venueName??luminaArtHall.name} orderNumber={order.orderNumber} items={order.confirmation.items} canceledCount={order.items.filter(i=>i.ticketStatus==="VOID").length}/>
    <Link href={detail} className={secondary}>예매 상세 보기</Link>
  </>;
}
