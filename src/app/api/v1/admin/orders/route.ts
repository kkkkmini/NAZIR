import { connection } from 'next/server';
import { handleAdminRead,handleMockContactSearch } from '@/server/admin/read-route';
import { adminReadDeps } from '@/server/admin/read-app-deps';
export async function GET(request:Request) {
  await connection();
  return handleAdminRead(request,adminReadDeps(request),{kind:'orders'});
}

export async function POST(request:Request){await connection();return handleMockContactSearch(request,adminReadDeps(request));}
