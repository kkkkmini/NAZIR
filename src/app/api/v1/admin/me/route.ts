import { connection } from 'next/server';
import { handleAdminMe } from '@/server/admin/auth-route';
import { adminRouteDeps } from '@/server/admin/app-deps';
export async function GET(request: Request) {
  await connection();
  return handleAdminMe(request,adminRouteDeps(request));
}
