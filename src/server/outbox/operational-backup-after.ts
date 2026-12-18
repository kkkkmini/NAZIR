import "server-only";
import {after} from "next/server";
import {backupEnabled,syncOperationalBackup} from "./operational-backup-worker";
/** Booking response and transaction are already complete. A provider error never changes the order response. */
export async function withOperationalBackup(result:Promise<Response>):Promise<Response>{
 const response=await result;
 if(response.ok&&backupEnabled()){
  after(async()=>{try{await syncOperationalBackup();}catch(e){console.error("BACKUP_SYNC_FAILED",e instanceof Error&&/^BACKUP_[A-Z_]+$/.test(e.message)?e.message:"PROVIDER_OR_DATABASE");}});
 }
 return response;
}
