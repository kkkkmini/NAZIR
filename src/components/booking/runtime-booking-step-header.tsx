import {Suspense} from "react";
import {connection} from "next/server";
import {manualTransferDevEnabled} from "@/server/booking/manual-transfer-customer";
import {BookingStepHeader} from "./booking-step-header";
export function RuntimeBookingStepHeader(props:{current:number;showTitle:string;tone?:"light"}){
 return <Suspense fallback={<div aria-hidden className="h-14 border-b border-rule md:h-16"/>}><RuntimeHeader {...props}/></Suspense>;
}
async function RuntimeHeader(props:{current:number;showTitle:string;tone?:"light"}){
 await connection();return <BookingStepHeader {...props} manualTransfer={manualTransferDevEnabled(process.env)}/>;
}
