import { connection } from 'next/server';
import { handleAdminReauth } from '@/server/admin/session-route';
import { adminRouteDeps } from '@/server/admin/app-deps';
export async function POST(request:Request){await connection();return handleAdminReauth(request,adminRouteDeps(request));}
