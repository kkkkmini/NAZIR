import { connection } from 'next/server';
import { handleAdminSeat } from '@/server/admin/seat-route';
import { adminSeatDeps } from '@/server/admin/seat-app-deps';
export async function POST(request:Request,context:{params:Promise<{id:string}>}) {
  await connection();
  const {id}=await context.params;
  return handleAdminSeat(request,adminSeatDeps(request),id,'SEAT_UNBLOCK');
}
