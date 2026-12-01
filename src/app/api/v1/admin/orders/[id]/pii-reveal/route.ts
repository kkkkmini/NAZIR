import {connection} from "next/server";
import {adminReadDeps} from "@/server/admin/read-app-deps";
import {handlePiiReveal} from "@/server/admin/pii-reveal-route";
export async function POST(request:Request,context:{params:Promise<{id:string}>}){
 await connection();
 const {id}=await context.params;
 return handlePiiReveal(request,adminReadDeps(request),id);
}
