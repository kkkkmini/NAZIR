import type { Metadata } from "next";
import {connection} from "next/server";
import {manualTransferDevEnabled} from "@/server/booking/manual-transfer-customer";
import { Suspense } from "react";
import { SystemView } from "@/components/admin/system/system";
import { LoadingBlock } from "@/components/admin/ui/primitives";

export const metadata: Metadata = { title: "서비스 상태" };

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <RuntimeSystem/>
    </Suspense>
  );
}

async function RuntimeSystem(){await connection();return <SystemView manualTransfer={manualTransferDevEnabled(process.env)}/>;}
