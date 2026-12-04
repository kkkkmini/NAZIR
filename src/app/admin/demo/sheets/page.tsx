import type { Metadata } from "next";
import { Suspense } from "react";
import { SheetsView } from "@/components/admin/system/system";
import { LoadingBlock } from "@/components/admin/ui/primitives";

export const metadata: Metadata = { title: "[데모] Google Sheets 연동" };

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <SheetsView />
    </Suspense>
  );
}
