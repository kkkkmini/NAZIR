import {connection} from "next/server";
import {transferAdminDeps} from "@/server/admin/manual-transfer-app-deps";
import {handleTransferExpiry} from "@/server/admin/manual-transfer-route";
export async function POST(request:Request){await connection();return handleTransferExpiry(request,transferAdminDeps(request));}
