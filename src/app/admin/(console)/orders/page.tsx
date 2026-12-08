import type { Metadata } from "next";
import {connection} from "next/server";
import {manualTransferDevEnabled} from "@/server/booking/manual-transfer-customer";
import { Suspense } from "react";
import { OrdersList } from "@/components/admin/orders/orders-list";
import { LoadingBlock } from "@/components/admin/ui/primitives";

export const metadata: Metadata = { title: "예매 관리" };

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <RuntimeOrders/>
    </Suspense>
  );
}

async function RuntimeOrders(){await connection();return <OrdersList manualTransfer={manualTransferDevEnabled(process.env)}/>;}
