import {Suspense} from "react";
import {connection} from "next/server";
import {manualTransferDevEnabled} from "@/server/booking/manual-transfer-customer";
import { AdminConsole } from "@/components/admin/shell/admin-shell";
import { RequestTime } from "@/components/admin/shell/request-time";

export default function ConsoleLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Suspense fallback={<p>운영 콘솔 확인 중…</p>}><RuntimeConsole>{children}</RuntimeConsole></Suspense>
      <RequestTime />
    </>
  );
}

async function RuntimeConsole({children}:{children:React.ReactNode}){await connection();return <AdminConsole manualTransfer={manualTransferDevEnabled(process.env)}>{children}</AdminConsole>;}
