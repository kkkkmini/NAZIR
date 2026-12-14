import {Suspense} from "react";
import {connection} from "next/server";
import {manualTransferDevEnabled} from "@/server/booking/manual-transfer-customer";
import { AdminConsole } from "@/components/admin/shell/admin-shell";
import { RequestTime } from "@/components/admin/shell/request-time";
import { ConsoleLoading } from "@/components/admin/shell/console-loading";

export default function ConsoleLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Suspense fallback={<ConsoleLoading />}><RuntimeConsole>{children}</RuntimeConsole></Suspense>
      <RequestTime />
    </>
  );
}

async function RuntimeConsole({children}:{children:React.ReactNode}){await connection();return <AdminConsole manualTransfer={manualTransferDevEnabled(process.env)}>{children}</AdminConsole>;}
