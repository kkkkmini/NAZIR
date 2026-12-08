import type { Metadata } from "next";
import {connection} from "next/server";
import {manualTransferDevEnabled} from "@/server/booking/manual-transfer-customer";
import { Suspense } from "react";
import { SheetsView } from "@/components/admin/system/system";
import { LoadingBlock } from "@/components/admin/ui/primitives";

export const metadata: Metadata = { title: "Google Sheets 연동" };

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <RuntimeSheets/>
    </Suspense>
  );
}

async function RuntimeSheets(){await connection();return <SheetsView manualTransfer={manualTransferDevEnabled(process.env)}/>;}
