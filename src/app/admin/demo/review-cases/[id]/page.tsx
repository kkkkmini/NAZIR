import type { Metadata } from "next";
import { Suspense } from "react";
import { ReviewCaseDetail } from "@/components/admin/review/review-cases";
import { LoadingBlock } from "@/components/admin/ui/primitives";

export const metadata: Metadata = { title: "[데모] 사안 상세" };

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <ReviewCaseDetail />
    </Suspense>
  );
}
