import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from 'next/server';
import {manualTransferDevEnabled} from '@/server/booking/manual-transfer-customer';
import { previewEmailOtpConfig } from '@/server/admin/preview-email-otp';
import { customerRefundEnabled } from '@/server/booking/customer-refund-app-deps';
import { LoginForm } from "@/components/admin/auth/login-form";
import { RequestTime } from "@/components/admin/shell/request-time";
import { LoadingBlock } from "@/components/admin/ui/primitives";

export const metadata: Metadata = { title: "로그인" };

async function RuntimeLoginForm(){
  await connection();
  return <LoginForm emailOtpEnabled={!!previewEmailOtpConfig(process.env)}
    manualTransfer={manualTransferDevEnabled(process.env)} refundDestinationAccess={customerRefundEnabled(process.env)}/>;
}

export default function AdminLoginPage() {
  return (
    <>
      <Suspense fallback={<LoadingBlock />}>
        <RuntimeLoginForm />
      </Suspense>
      <RequestTime />
    </>
  );
}
