import type { Metadata } from "next";
import {connection} from "next/server";
import {redirect} from "next/navigation";
import {manualTransferDevEnabled} from "@/server/booking/manual-transfer-customer";
import { Suspense } from "react";
import { ShowsView } from "@/components/admin/shows/shows";
import { LoadingBlock } from "@/components/admin/ui/primitives";

export const metadata: Metadata = { title: "공연·회차" };

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <RuntimeShows />
    </Suspense>
  );
}

async function RuntimeShows(){await connection();if(manualTransferDevEnabled(process.env))redirect("/admin/seats");return <ShowsView/>;}
