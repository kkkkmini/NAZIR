import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { manualTransferDevEnabled } from "@/server/booking/manual-transfer-customer";
import { SeatManager } from "@/components/admin/seats/seat-manager";
import { LoadingBlock } from "@/components/admin/ui/primitives";

export const metadata: Metadata = { title: "좌석 관리" };

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <RuntimeSeats />
    </Suspense>
  );
}

async function RuntimeSeats() { await connection(); return <SeatManager manualTransfer={manualTransferDevEnabled(process.env)} />; }
