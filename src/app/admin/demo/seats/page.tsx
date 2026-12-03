import type { Metadata } from "next";
import { Suspense } from "react";
import { SeatManager } from "@/components/admin/seats/seat-manager";
import { LoadingBlock } from "@/components/admin/ui/primitives";

export const metadata: Metadata = { title: "[데모] 좌석 관리" };

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <SeatManager />
    </Suspense>
  );
}
