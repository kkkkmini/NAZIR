import { connection } from 'next/server';
import { handlePreviewEmailCode } from '@/server/admin/auth-route';
import { adminRouteDeps } from '@/server/admin/app-deps';
export async function POST(request:Request){await connection();return handlePreviewEmailCode(request,adminRouteDeps(request));}
