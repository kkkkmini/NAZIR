import {Suspense} from "react";
import {connection} from "next/server";
import {notFound} from "next/navigation";
import {manualTransferDevEnabled} from "@/server/booking/manual-transfer-customer";
import {DepositQueue} from "@/components/admin/payments/deposit-queue";
export default function Page(){return <Suspense fallback={<p>입금 관리 불러오는 중…</p>}><Loader/></Suspense>;}
async function Loader(){await connection();if(!manualTransferDevEnabled(process.env))notFound();return <DepositQueue/>;}
