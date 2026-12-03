import type { Metadata } from "next";
import { Suspense } from "react";
import { SystemView } from "@/components/admin/system/system";
import { LoadingBlock } from "@/components/admin/ui/primitives";

export const metadata: Metadata = { title: "[데모] 시스템 상태" };

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <SystemView />
    </Suspense>
  );
}
