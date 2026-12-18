import {connection} from "next/server";
import {checkCronAuthorization} from "@/server/jobs/cron-auth";
import {backupEnabled,syncOperationalBackup} from "@/server/outbox/operational-backup-worker";
export const maxDuration=60;
export async function GET(request:Request){
 await connection();
 const headers={"Cache-Control":"no-store"};
 const auth=checkCronAuthorization(request.headers,process.env.CRON_SECRET);
 if(!auth.ok)return Response.json({error:auth.code},{status:auth.status,headers});
 if(!backupEnabled())return Response.json({error:"BACKUP_DISABLED"},{status:503,headers});
 try{return Response.json({ok:true,...await syncOperationalBackup()},{headers});}
 catch(e){console.error("BACKUP_SYNC_FAILED",e instanceof Error&&/^BACKUP_[A-Z_]+$/.test(e.message)?e.message:"PROVIDER_OR_DATABASE");return Response.json({error:"BACKUP_SYNC_FAILED"},{status:503,headers});}
}
