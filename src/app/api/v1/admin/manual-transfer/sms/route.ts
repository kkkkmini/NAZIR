import { connection } from "next/server";
import { transferAdminDeps } from "@/server/admin/manual-transfer-app-deps";
import { handleSms } from "@/server/admin/manual-sms";
async function handler(request: Request) {
  await connection();
  return handleSms(request, transferAdminDeps(request));
}
export { handler as GET, handler as POST };
