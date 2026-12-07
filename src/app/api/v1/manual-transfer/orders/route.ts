import {connection} from "next/server";
import {orderAppDeps} from "@/server/booking/order-app-deps";
import {handleCreateOrder} from "@/server/booking/order-route";
export async function POST(request:Request){await connection();return handleCreateOrder(request,orderAppDeps,true);}
