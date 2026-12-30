import {canonicalDatabaseHost,parseDatabaseUrl} from "./database-config";
type Env=Record<string,string|undefined>;
export const MANUAL_TRANSFER_BRANCH="track-f/manual-transfer-launch";
export const MANUAL_TRANSFER_DB_HOST="ep-wispy-sky-biuik48v.c-5.ap-southeast-1.aws.neon.tech";
export function isStagingQaBranch(env:Env):boolean{
 return env.VERCEL_ENV==="preview"&&env.VERCEL_GIT_COMMIT_REF==="staging/phase1";
}
// Fail closed on every other branch, host, database, role and provider combination.
export function stagingQaAllowed(env:Env):boolean{
 if(!isStagingQaBranch(env)||env.NAZIR_STAGING_QA_ENABLED!=="true"||env.NAZIR_RUNTIME_ENV!=="test"||env.NAZIR_MANUAL_TRANSFER_DEV_ENABLED!=="true"||env.PAYMENT_PROVIDER!=="manual_transfer"||env.IDENTITY_PROVIDER!=="kakao")return false;
 try{
  const db=parseDatabaseUrl(env.DATABASE_URL);
  return canonicalDatabaseHost(db.host)==="ep-frosty-band-br35ujw0.c-6.ap-southeast-1.aws.neon.tech"&&db.port==="5432"&&db.database==="nazir_staging_test"&&db.user==="nazir_staging_owner"&&!env.DATABASE_URL_UNPOOLED?.trim();
 }catch{return false;}
}
export function isManualTransferPreviewBranch(env:Env):boolean{
 return isStagingQaBranch(env)||(env.VERCEL_ENV==="preview"&&env.VERCEL_GIT_COMMIT_REF===MANUAL_TRANSFER_BRANCH);
}
export function manualTransferPreviewAllowed(env:Env):boolean{
 if(isStagingQaBranch(env))return stagingQaAllowed(env);
 if(!isManualTransferPreviewBranch(env)||env.NAZIR_RUNTIME_ENV!=="test"||env.NAZIR_MANUAL_TRANSFER_DEV_ENABLED!=="true"||env.PAYMENT_PROVIDER!=="manual_transfer"||env.IDENTITY_PROVIDER!=="kakao")return false;
 try{
 const db=parseDatabaseUrl(env.DATABASE_URL);
 return canonicalDatabaseHost(db.host)===MANUAL_TRANSFER_DB_HOST&&db.port==="5432"&&db.database==="nazir_manual_transfer_test"&&db.user==="nazir_transfer_runtime"&&!env.DATABASE_URL_UNPOOLED?.trim();
 }catch{return false;}
}
