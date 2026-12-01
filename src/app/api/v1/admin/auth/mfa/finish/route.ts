import {connection} from "next/server";
import {adminRouteDeps} from "@/server/admin/app-deps";
import {handleMfaEnrollment} from "@/server/admin/mfa-route";
export async function POST(request:Request){
  await connection();
  return handleMfaEnrollment(request,adminRouteDeps(request),"finish");
}
