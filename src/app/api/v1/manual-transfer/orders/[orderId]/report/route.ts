import {withOperationalBackup} from "@/server/outbox/operational-backup-after";
import {connection} from "next/server";
import {orderAppDeps} from "@/server/booking/order-app-deps";
import {handleTransferReport} from "@/server/booking/order-route";
export const maxDuration=60;
export async function POST(request:Request,{params}:{params:Promise<{orderId:string}>}){await connection();return withOperationalBackup(handleTransferReport(request,orderAppDeps,(await params).orderId));}
