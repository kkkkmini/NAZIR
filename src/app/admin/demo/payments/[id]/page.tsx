import type { Metadata } from "next";
import { Suspense } from "react";
import { PaymentDetailView } from "@/components/admin/payments/payments";
import { LoadingBlock } from "@/components/admin/ui/primitives";

export const metadata: Metadata = { title: "[데모] 결제 상세" };

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <PaymentDetailView />
    </Suspense>
  );
}
