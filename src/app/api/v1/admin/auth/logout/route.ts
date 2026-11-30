import { connection } from 'next/server';
import { handleAdminLogout } from '@/server/admin/auth-route';
import { adminRouteDeps } from '@/server/admin/app-deps';
export async function POST(request: Request) {
  await connection();
  return handleAdminLogout(request,adminRouteDeps(request));
}
