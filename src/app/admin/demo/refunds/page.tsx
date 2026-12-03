import type { Metadata } from "next";
import { Suspense } from "react";
import { RefundsList } from "@/components/admin/refunds/refunds-list";
import { LoadingBlock } from "@/components/admin/ui/primitives";

export const metadata: Metadata = { title: "[데모] 환불 관리" };

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <RefundsList />
    </Suspense>
  );
}
