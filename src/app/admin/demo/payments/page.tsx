import type { Metadata } from "next";
import { Suspense } from "react";
import { PaymentsList } from "@/components/admin/payments/payments";
import { LoadingBlock } from "@/components/admin/ui/primitives";

export const metadata: Metadata = { title: "[데모] 결제 관리" };

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <PaymentsList />
    </Suspense>
  );
}
