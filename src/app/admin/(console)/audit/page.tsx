import type { Metadata } from "next";
import { Suspense } from "react";
import { AuditLogView } from "@/components/admin/audit/audit-log";
import { LoadingBlock } from "@/components/admin/ui/primitives";

export const metadata: Metadata = { title: "작업 기록" };

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <AuditLogView />
    </Suspense>
  );
}
