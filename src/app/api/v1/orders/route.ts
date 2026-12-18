import {withOperationalBackup} from "@/server/outbox/operational-backup-after";
import { connection } from "next/server";
import { orderAppDeps } from "@/server/booking/order-app-deps";
import { handleCreateOrder } from "@/server/booking/order-route";
import { bookingTxDeps } from "@/server/booking/app-deps";
import { handleOrderRead } from "@/server/booking/order-read-route";

/** Create an order: seats held for 7 minutes (API_SPEC §4.4). Request time only, never cached. */
export const maxDuration=60;
export async function POST(request: Request) {
  await connection();
  return withOperationalBackup(handleCreateOrder(request, orderAppDeps));
}

export async function GET(request: Request) {
  await connection();
  return handleOrderRead(request, bookingTxDeps, "list");
}
