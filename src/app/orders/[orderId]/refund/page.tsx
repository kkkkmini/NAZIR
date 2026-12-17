import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { CustomerLoading } from "@/components/site/customer-loading";
import { OrderPageHeader } from "@/components/orders/order-page-header";
import { CustomerRefundForm } from "@/components/orders/customer-refund-form";
import { bookingDetailHref, bookingListHref } from "@/components/orders/customer-order-model";
import { getOrderDetail } from "@/server/orders/get-order-detail";
import { customerRefundEnabled } from "@/server/booking/customer-refund-app-deps";

export const metadata:Metadata={title:"취소 · 환불 | NAZIR",robots:{index:false,follow:false}};
type Props=PageProps<"/orders/[orderId]/refund">;
export default function Page(props:Props){
  return <div className="theme-a flex min-h-dvh flex-1 flex-col"><Suspense fallback={<><OrderPageHeader title="취소 · 환불" backHref="/orders"/><CustomerLoading label="예매 정보를 불러오는 중"/></>}><Loader params={props.params} searchParams={props.searchParams}/></Suspense></div>;
}
async function Loader({params,searchParams}:{params:Props["params"];searchParams:Props["searchParams"]}){
  const [{orderId},context]=await Promise.all([params,searchParams]);
  const order=await getOrderDetail(orderId);
  const detail=bookingDetailHref(orderId,context),list=bookingListHref(context);
  if(order.kind==="live"&&order.paymentMode==="MANUAL_TRANSFER"&&["PAID","REFUNDED"].includes(order.status)&&order.viewer.purpose!=="ORDER_ACCESS"&&customerRefundEnabled(process.env)){
    return <CustomerRefundForm key={orderId} orderId={orderId} showTitle={order.show.title} startsAt={order.session.startsAt} detailHref={detail}/>;
  }
  return <><OrderPageHeader title="취소 · 환불" backHref={order.kind==="live"?detail:list}/><main className="mx-auto grid w-full max-w-[35rem] gap-3 px-5 py-8"><h2 className="text-xl font-bold">취소 · 환불 정보를 확인할 수 없습니다.</h2><p className="text-sm text-char-2">{order.kind==="identity-required"?"예매에 사용한 카카오 계정으로 로그인해 주세요.":"취소 가능 여부는 예매 상세에서 확인해 주세요."}</p><Link href={order.kind==="live"?detail:list} className="text-sm font-semibold underline underline-offset-4">{order.kind==="live"?"예매 상세로":"내 예매로"}</Link></main></>;
}
