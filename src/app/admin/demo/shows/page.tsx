import type { Metadata } from "next";
import { Suspense } from "react";
import { ShowsView } from "@/components/admin/shows/shows";
import { LoadingBlock } from "@/components/admin/ui/primitives";

export const metadata: Metadata = { title: "[데모] 공연·회차" };

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <ShowsView />
    </Suspense>
  );
}
