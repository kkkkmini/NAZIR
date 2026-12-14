import {connection} from "next/server";
import {transferAdminDeps} from "@/server/admin/manual-transfer-app-deps";
import {handleFieldSeats} from "@/server/admin/field-seat-route";
export async function GET(request:Request){await connection();return handleFieldSeats(request,transferAdminDeps(request));}
export async function POST(request:Request){await connection();return handleFieldSeats(request,transferAdminDeps(request));}
