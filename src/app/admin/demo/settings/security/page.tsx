import type { Metadata } from "next";
import { Suspense } from "react";
import { SecurityView } from "@/components/admin/settings/settings";
import { LoadingBlock } from "@/components/admin/ui/primitives";

export const metadata: Metadata = { title: "[데모] 보안 설정" };

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <SecurityView />
    </Suspense>
  );
}
