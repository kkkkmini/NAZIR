import { CustomerLoadingPage } from "@/components/site/customer-loading";
import {Suspense} from "react";
import {connection} from "next/server";
import {notFound} from "next/navigation";
import {manualTransferDevEnabled} from "@/server/booking/manual-transfer-customer";
import {ManualTransferCheckout} from "@/components/order/manual-transfer-checkout";
import {BookingStepHeader} from "@/components/booking/booking-step-header";
import {nazir} from "@/content/nazir";
export default function Page(props:PageProps<"/booking/transfer">){return <Suspense fallback={<CustomerLoadingPage label="예매 정보를 불러오는 중"/>}><Loader searchParams={props.searchParams}/></Suspense>;}
async function Loader({searchParams}:{searchParams:PageProps<"/booking/transfer">["searchParams"]}){
 await connection();if(!manualTransferDevEnabled(process.env))notFound();
 const p=await searchParams;
 return <div className="theme-a flex flex-1 flex-col"><BookingStepHeader manualTransfer current={typeof p.orderId==="string" && p.orderId ? 4 : 3} showTitle={nazir.title} tone="light"/><main className="mx-auto w-full max-w-5xl px-5 py-8 sm:px-8 md:py-12"><ManualTransferCheckout sessionId={typeof p.session==="string"?p.session:""} orderId={typeof p.orderId==="string"?p.orderId:""}/></main></div>;
}
