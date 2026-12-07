import {connection} from "next/server";
import {orderAppDeps} from "@/server/booking/order-app-deps";
import {handleTransferReport} from "@/server/booking/order-route";
export async function POST(request:Request,{params}:{params:Promise<{orderId:string}>}){await connection();return handleTransferReport(request,orderAppDeps,(await params).orderId);}
