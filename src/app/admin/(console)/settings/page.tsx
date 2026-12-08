import type { Metadata } from "next";
import {connection} from "next/server";
import {manualTransferDevEnabled} from "@/server/booking/manual-transfer-customer";
import { Suspense } from "react";
import { SettingsView } from "@/components/admin/settings/settings";
import { LoadingBlock } from "@/components/admin/ui/primitives";

export const metadata: Metadata = { title: "설정" };

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <RuntimeSettings />
    </Suspense>
  );
}

async function RuntimeSettings(){await connection();return <SettingsView manualTransfer={manualTransferDevEnabled(process.env)} />;}
