import {connection} from "next/server";
import {adminRouteDeps} from "@/server/admin/app-deps";
import {handleAccountControl} from "@/server/admin/account-control-route";
export async function POST(request:Request,context:{params:Promise<{id:string}>}){
 await connection();
 const {id}=await context.params;
 return handleAccountControl(request,adminRouteDeps(request),id);
}
