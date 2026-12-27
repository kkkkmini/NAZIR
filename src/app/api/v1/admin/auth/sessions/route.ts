import { connection } from 'next/server';
import { handleAdminDeviceSessions } from '@/server/admin/session-route';
import { adminRouteDeps } from '@/server/admin/app-deps';
export async function GET(request:Request){await connection();return handleAdminDeviceSessions(request,adminRouteDeps(request));}
export async function POST(request:Request){await connection();return handleAdminDeviceSessions(request,adminRouteDeps(request));}
