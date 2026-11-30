import { connection } from 'next/server';
import { handleAdminLogin } from '@/server/admin/auth-route';
import { adminRouteDeps } from '@/server/admin/app-deps';
export async function POST(request: Request) {
  await connection();
  return handleAdminLogin(request,adminRouteDeps(request));
}
