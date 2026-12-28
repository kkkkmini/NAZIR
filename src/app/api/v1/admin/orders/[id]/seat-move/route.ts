import {connection} from "next/server";
import {withOperationalBackup} from "@/server/outbox/operational-backup-after";
import {handleSeatMove} from "@/server/admin/seat-move-route";
import {adminSeatDeps} from "@/server/admin/seat-app-deps";
export const maxDuration=60;
export async function POST(request:Request,context:{params:Promise<{id:string}>}){
  await connection();
  const {id}=await context.params;
  return withOperationalBackup(handleSeatMove(request,adminSeatDeps(request),id));
}
