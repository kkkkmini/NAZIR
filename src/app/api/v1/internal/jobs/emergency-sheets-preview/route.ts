import {connection} from "next/server";
import {checkCronAuthorization} from "@/server/jobs/cron-auth";
import {operationalCronSecret} from "@/server/jobs/manual-job-config";
import {emergencySheetsConfig,writeEmergencyGeneration} from "@/server/outbox/emergency-sheets";
import {readEmergencySnapshot} from "@/server/outbox/emergency-snapshot";
import {GoogleServiceAuth} from "@/server/outbox/google-service-auth";
import {prismaTx} from "@/server/identity/start-app-deps";
import {loadKeyring} from "@/server/lib/secrets";
const headers={"Cache-Control":"no-store"};
/** Explicitly invoked isolated pilot only. No scheduling or production activation. */
export async function POST(request:Request){
 await connection();
 const auth=checkCronAuthorization(request.headers,operationalCronSecret(process.env));
 if(!auth.ok)return Response.json({error:{code:auth.code}},{status:auth.status,headers});
 try{
  const c=emergencySheetsConfig(process.env);
  if(!c)return Response.json({error:{code:"JOB_UNAVAILABLE"}},{status:503,headers});
  const snapshot=await prismaTx(async tx=>{
    const [db]=await tx<{name:string}>(`SELECT current_database() AS name`,[]);
    if(db?.name!=="nazir_manual_transfer_test")throw Error("BACKUP_DB_MISMATCH");
    return readEmergencySnapshot(tx,c.showId,c.includeContacts?loadKeyring(process.env,"NAZIR_PII_ENC"):null);
  });
  return Response.json(await writeEmergencyGeneration(snapshot,c.spreadsheetId,new GoogleServiceAuth(c)),{headers});
 }catch{return Response.json({error:{code:"EMERGENCY_BACKUP_FAILED"}},{status:500,headers});}
}
