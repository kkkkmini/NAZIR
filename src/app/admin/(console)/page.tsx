import type { Metadata } from "next";
import {connection} from "next/server";
import {manualTransferDevEnabled} from "@/server/booking/manual-transfer-customer";
import { Suspense } from "react";
import { Dashboard } from "@/components/admin/dashboard/dashboard";
import { LoadingBlock } from "@/components/admin/ui/primitives";

export const metadata: Metadata = { title: "운영 현황" };

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <RuntimeDashboard />
    </Suspense>
  );
}

async function RuntimeDashboard(){await connection();return <Dashboard manualTransfer={manualTransferDevEnabled(process.env)}/>;}
