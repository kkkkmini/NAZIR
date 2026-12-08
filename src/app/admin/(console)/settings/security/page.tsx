import type { Metadata } from "next";
import {connection} from "next/server";
import {manualTransferDevEnabled} from "@/server/booking/manual-transfer-customer";
import {previewEmailOtpConfig} from "@/server/admin/preview-email-otp";
import { Suspense } from "react";
import { SecurityView } from "@/components/admin/settings/settings";
import { LoadingBlock } from "@/components/admin/ui/primitives";

export const metadata: Metadata = { title: "보안 설정" };

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <RuntimeSecurity />
    </Suspense>
  );
}

async function RuntimeSecurity(){await connection();return <SecurityView manualTransfer={manualTransferDevEnabled(process.env)} emailOtpEnabled={!!previewEmailOtpConfig(process.env)}/>;}
