import {withOperationalBackup} from "@/server/outbox/operational-backup-after";
import {connection} from "next/server";
import {orderAppDeps} from "@/server/booking/order-app-deps";
import {handleCreateOrder} from "@/server/booking/order-route";
export const maxDuration=60;
export async function POST(request:Request){await connection();return withOperationalBackup(handleCreateOrder(request,orderAppDeps,true));}
