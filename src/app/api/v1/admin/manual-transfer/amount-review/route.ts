import {connection} from "next/server";
import {transferAdminDeps} from "@/server/admin/manual-transfer-app-deps";
import {handleAmountReview} from "@/server/admin/manual-transfer-route";
export async function POST(request:Request){await connection();return handleAmountReview(request,transferAdminDeps(request));}
