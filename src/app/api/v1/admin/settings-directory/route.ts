import { connection } from "next/server";
import { handleSettingsDirectory } from "@/server/admin/settings-directory";
import { adminReadDeps } from "@/server/admin/read-app-deps";
export async function GET(request:Request){
  await connection();
  return handleSettingsDirectory(request,adminReadDeps(request));
}

import {handleManagedAccount} from "@/server/admin/managed-accounts";
import {adminRouteDeps} from "@/server/admin/app-deps";
export async function POST(request:Request){await connection();return handleManagedAccount(request,adminRouteDeps(request));}
