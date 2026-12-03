import type { Metadata } from "next";
import { Suspense } from "react";
import { OrdersList } from "@/components/admin/orders/orders-list";
import { LoadingBlock } from "@/components/admin/ui/primitives";

export const metadata: Metadata = { title: "[데모] 주문 관리" };

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <OrdersList />
    </Suspense>
  );
}
