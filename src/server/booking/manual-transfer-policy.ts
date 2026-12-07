/** Pure policy; caller supplies DB time read AFTER acquiring the shared order locks. */
export const TRANSFER_DEPOSIT_MS=10*60_000;
export const TRANSFER_PROTECTION_MS=20*60_000;
export type TransferPhase="DEPOSIT_OPEN"|"REPORT_ONLY"|"RELEASE_DUE"|"REPORTED"|"CLOSED";
export interface TransferWindow {depositDueAtMs:number;holdExpiresAtMs:number}
export function transferWindow(createdAtMs:number):TransferWindow{
 if(!Number.isSafeInteger(createdAtMs)||createdAtMs<0||!Number.isSafeInteger(createdAtMs+TRANSFER_PROTECTION_MS))throw new Error("invalid DB time");
 return {depositDueAtMs:createdAtMs+TRANSFER_DEPOSIT_MS,holdExpiresAtMs:createdAtMs+TRANSFER_PROTECTION_MS};
}
export function transferPhase(input:TransferWindow&{dbNowMs:number;reportedAtMs:number|null;closed:boolean}):TransferPhase{
 const {depositDueAtMs,holdExpiresAtMs,dbNowMs,reportedAtMs,closed}=input;
 if(![depositDueAtMs,holdExpiresAtMs,dbNowMs].every(Number.isSafeInteger)||holdExpiresAtMs-depositDueAtMs!==TRANSFER_DEPOSIT_MS||dbNowMs<0)throw new Error("invalid transfer window");
 if(reportedAtMs!==null&&(!Number.isSafeInteger(reportedAtMs)||reportedAtMs<depositDueAtMs-TRANSFER_DEPOSIT_MS||reportedAtMs>=holdExpiresAtMs||reportedAtMs>dbNowMs))throw new Error("invalid report time");
 if(closed)return "CLOSED";
 if(reportedAtMs!==null)return "REPORTED";
 if(dbNowMs<depositDueAtMs)return "DEPOSIT_OPEN";
 if(dbNowMs<holdExpiresAtMs)return "REPORT_ONLY";
 return "RELEASE_DUE";
}
export function reportAllowed(phase:TransferPhase):boolean{return phase==="DEPOSIT_OPEN"||phase==="REPORT_ONLY"||phase==="REPORTED";}
export function expiryAllowed(phase:TransferPhase):boolean{return phase==="RELEASE_DUE";}
