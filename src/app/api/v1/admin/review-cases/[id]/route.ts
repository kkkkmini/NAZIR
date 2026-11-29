import { connection } from 'next/server';
import { handleAdminRead } from '@/server/admin/read-route';
import { adminReadDeps } from '@/server/admin/read-app-deps';
export async function GET(request:Request,context:{params:Promise<{id:string}>}) {
  await connection();
  const {id}=await context.params;
  return handleAdminRead(request,adminReadDeps(request),{kind:'review-cases',id});
}
