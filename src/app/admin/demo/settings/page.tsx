import type { Metadata } from "next";
import { Suspense } from "react";
import { SettingsView } from "@/components/admin/settings/settings";
import { LoadingBlock } from "@/components/admin/ui/primitives";

export const metadata: Metadata = { title: "[데모] 관리자 설정" };

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <SettingsView />
    </Suspense>
  );
}
