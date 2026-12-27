import { checkCronAuthorization } from "@/server/jobs/cron-auth";
import { deleteExpiredVisitors } from "@/server/marketing/store";
export async function GET(request:Request) {
  const headers={"Cache-Control":"no-store"};
  const auth=checkCronAuthorization(request.headers,process.env.CRON_SECRET);
  if (!auth.ok) return Response.json({error:auth.code},{status:auth.status,headers});
  try { const {count}=await deleteExpiredVisitors(); return Response.json({ok:true,count},{headers}); }
  catch {return Response.json({error:"MARKETING_RETENTION_FAILED"},{status:503,headers});}
}
