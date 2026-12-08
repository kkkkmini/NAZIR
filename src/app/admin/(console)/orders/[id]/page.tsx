import type { Metadata } from "next";
import { Suspense } from "react";
import {connection} from "next/server";
import {manualTransferDevEnabled} from "@/server/booking/manual-transfer-customer";
import { OrderDetailView } from "@/components/admin/orders/order-detail";
import { LoadingBlock } from "@/components/admin/ui/primitives";

export const metadata: Metadata = { title: "주문 상세" };

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <RuntimeOrderDetail/>
    </Suspense>
  );
}

async function RuntimeOrderDetail(){await connection();return <OrderDetailView manualTransfer={manualTransferDevEnabled(process.env)}/>;}
