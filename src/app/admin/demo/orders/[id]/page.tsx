import type { Metadata } from "next";
import { Suspense } from "react";
import { OrderDetailView } from "@/components/admin/orders/order-detail";
import { LoadingBlock } from "@/components/admin/ui/primitives";

export const metadata: Metadata = { title: "[데모] 주문 상세" };

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <OrderDetailView />
    </Suspense>
  );
}
