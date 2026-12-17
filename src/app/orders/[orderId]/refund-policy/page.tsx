import type { Metadata } from "next";
import { Suspense } from "react";
import { RefundPolicy } from "@/components/site/refund-policy";
import { bookingListHref, bookingRefundHref } from "@/components/orders/customer-order-model";
import { getOrderDetail } from "@/server/orders/get-order-detail";
import { customerRefundEnabled } from "@/server/booking/customer-refund-app-deps";

export const metadata: Metadata = { title:"취소·환불 규정 · NAZIR", robots:{index:false,follow:false} };
type Props = PageProps<"/orders/[orderId]/refund-policy">;

export default function Page(props: Props) {
  return <Suspense fallback={<RefundPolicy />}><Loader params={props.params} searchParams={props.searchParams}/></Suspense>;
}

async function Loader({params,searchParams}:{params:Props["params"];searchParams:Props["searchParams"]}) {
  const [{orderId},context] = await Promise.all([params,searchParams]);
  const order = await getOrderDetail(orderId);
  if(order.kind==="live" && order.paymentMode==="MANUAL_TRANSFER" && ["PAID","REFUNDED"].includes(order.status) && order.viewer.purpose!=="ORDER_ACCESS" && customerRefundEnabled(process.env)) {
    return <RefundPolicy refundHref={bookingRefundHref(orderId,context)} refundLabel={order.status==="PAID"&&order.items.some(i=>i.ticketStatus==="ISSUED")?"예매 취소 · 환불":"취소 · 환불 내역"}/>;
  }
  return <RefundPolicy refundHref={bookingListHref(context)}/>;
}
