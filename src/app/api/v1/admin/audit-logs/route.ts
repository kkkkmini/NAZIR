import { connection } from 'next/server';
import { handleAuditRead } from '@/server/admin/audit-read';
import { adminReadDeps } from '@/server/admin/read-app-deps';
export async function GET(request:Request){
  await connection();
  return handleAuditRead(request,adminReadDeps(request));
}
