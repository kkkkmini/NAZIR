import {canonicalDatabaseHost,parseDatabaseUrl} from "./database-config";
type Env=Record<string,string|undefined>;
export const MANUAL_TRANSFER_BRANCH="track-f/manual-transfer-launch";
export const MANUAL_TRANSFER_DB_HOST="ep-wispy-sky-biuik48v.c-5.ap-southeast-1.aws.neon.tech";
export function isManualTransferPreviewBranch(env:Env):boolean{
 return env.VERCEL_ENV==="preview"&&[MANUAL_TRANSFER_BRANCH,"develop/phase2","feature/phase2-sms"].includes(env.VERCEL_GIT_COMMIT_REF??"");
}
export function manualTransferPreviewAllowed(env:Env):boolean{
 if(!isManualTransferPreviewBranch(env)||env.NAZIR_RUNTIME_ENV!=="test"||env.NAZIR_MANUAL_TRANSFER_DEV_ENABLED!=="true"||env.PAYMENT_PROVIDER!=="manual_transfer"||env.IDENTITY_PROVIDER!=="kakao")return false;
 try{
 const db=parseDatabaseUrl(env.DATABASE_URL);
 return canonicalDatabaseHost(db.host)===MANUAL_TRANSFER_DB_HOST&&db.port==="5432"&&db.database==="nazir_manual_transfer_test"&&db.user==="nazir_transfer_runtime"&&!env.DATABASE_URL_UNPOOLED?.trim();
 }catch{return false;}
}
