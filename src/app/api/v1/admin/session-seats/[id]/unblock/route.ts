import {withOperationalBackup} from "@/server/outbox/operational-backup-after";
import { connection } from 'next/server';
import { handleAdminSeat } from '@/server/admin/seat-route';
import { adminSeatDeps } from '@/server/admin/seat-app-deps';
export const maxDuration=60;
export async function POST(request:Request,context:{params:Promise<{id:string}>}) {
  await connection();
  const {id}=await context.params;
  return withOperationalBackup(handleAdminSeat(request,adminSeatDeps(request),id,'SEAT_UNBLOCK'));
}
