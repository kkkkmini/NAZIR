import type { Metadata } from "next";
import { Suspense } from "react";
import { ReviewCasesList } from "@/components/admin/review/review-cases";
import { LoadingBlock } from "@/components/admin/ui/primitives";

export const metadata: Metadata = { title: "[데모] 확인 필요 사안" };

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <ReviewCasesList />
    </Suspense>
  );
}
