import { expect, it, vi } from "vitest";
import { protectedPhase1QaAllowed, PHASE1_BRANCH, PHASE1_DATABASE_HOST } from "../../src/server/config/phase1-protected-qa";
import { loadRuntimeConfig } from "../../src/server/config/runtime-config";
import { manualTransferDevEnabled } from "../../src/server/booking/manual-transfer-customer";
import { previewEmailOtpConfig, resolvePreviewEmailOtp, previewEmailActionAllowed, managedAccountsEnabled, managedEmailEnabled, eligibleEmailAccount, MANAGED_EMAIL_PASSWORD } from "../../src/server/admin/preview-email-otp";
import { resolveAdminAccess } from "../../src/server/admin/auth-access";
import { operationalCronSecret, expiryJobScope } from "../../src/server/jobs/manual-job-config";
import { AdminPermissionDenied, requireAdminInTx } from "../../src/server/admin/session-store";
import type { SqlExecutor } from "../../src/server/db/sql";
const env = {VERCEL_ENV:"production",VERCEL_GIT_COMMIT_REF:PHASE1_BRANCH,NAZIR_RUNTIME_ENV:"production",
 NAZIR_PROTECTED_PHASE1_QA:"true",PAYMENT_PROVIDER:"manual_transfer",IDENTITY_PROVIDER:"kakao",
 NAZIR_APP_ORIGIN:"https://nazirticket.com",NAZIR_ADMIN_APP_ORIGIN:"https://admin.nazirticket.com",
 DATABASE_URL:`postgresql://nazir_runtime:fake@${PHASE1_DATABASE_HOST}/nazir_production`};
it("requires exact production branch, runtime role, DB, origins and explicit QA flag",()=>{
 expect(protectedPhase1QaAllowed(env)).toBe(true);
 expect(loadRuntimeConfig(env)).toMatchObject({runtimeEnv:"production",payment:{kind:"manual_transfer",stage:"SANDBOX"},identity:{kind:"kakao"},mockControlRoutesEnabled:false});
 expect(manualTransferDevEnabled(env)).toBe(true);
 for(const patch of [{VERCEL_ENV:"preview"},{VERCEL_GIT_COMMIT_REF:"main"},{NAZIR_PROTECTED_PHASE1_QA:"false"},
 {DATABASE_URL:env.DATABASE_URL.replace("nazir_runtime","nazir_owner")},{DATABASE_URL:env.DATABASE_URL.replace("nazir_production","nazir_production_test")},
 {DATABASE_URL_UNPOOLED:env.DATABASE_URL},{NAZIR_ADMIN_APP_ORIGIN:"https://other.example.com"},{IDENTITY_PROVIDER:"mock"}]){
   expect(protectedPhase1QaAllowed({...env,...patch})).toBe(false);
   expect(manualTransferDevEnabled({...env,...patch})).toBe(false);
   expect(()=>loadRuntimeConfig({...env,...patch})).toThrow();
 }
});
it("enables registered managed accounts only with explicit flags while retaining protected business permissions",()=>{
 const e={...env,NAZIR_PHASE1_QA_ADMIN_EMAIL:"operator@example.com",NAZIR_ADMIN_STRICT_MFA:"true",NAZIR_ADMIN_EMAIL_OTP_ENABLED:"true",RESEND_API_KEY:"fake",NAZIR_ADMIN_EMAIL_FROM:"auth@nazirticket.com",NAZIR_ADMIN_PROFILE_EDIT_ENABLED:"true",NAZIR_ADMIN_MANAGED_EMAIL_ENABLED:"true"};
 expect(resolveAdminAccess(env,true)).toBe(false);
 expect(resolveAdminAccess(e,false)).toBe(false);
 expect(resolveAdminAccess(e,true)).toBe("MFA_REQUIRED");
 const c=previewEmailOtpConfig(e)!;
 expect(c).toMatchObject({account:"operator@example.com",managed:true,protectedQa:true});
 const other=resolvePreviewEmailOtp(e,"other@example.com")!;
 expect(other).toMatchObject({account:"other@example.com",recipient:"other@example.com",managed:true,protectedQa:true});
 const a={id:"test",email:"other@example.com",role:"STAFF",is_active:true,password_hash:MANAGED_EMAIL_PASSWORD,mfa_secret_encrypted:null};
 expect(eligibleEmailAccount(a,other)).toBe(true);
 expect(eligibleEmailAccount({...a,is_active:false},other)).toBe(false);
 expect(eligibleEmailAccount({...a,password_hash:"legacy"},other)).toBe(false);
 expect(eligibleEmailAccount({...a,email:"unregistered@example.com"},other)).toBe(false);
 expect(resolvePreviewEmailOtp(e,"other@example.test")).toBeNull();
 expect(resolvePreviewEmailOtp({...e,NAZIR_ADMIN_MANAGED_EMAIL_ENABLED:"false"},"other@example.com")).toBeNull();
 expect(managedAccountsEnabled(e)).toBe(true);
 expect(managedEmailEnabled(e)).toBe(true);
 expect(managedAccountsEnabled({...e,NAZIR_ADMIN_PROFILE_EDIT_ENABLED:"false"})).toBe(false);
 expect(managedAccountsEnabled({...e,NAZIR_PROTECTED_PHASE1_QA:"false"})).toBe(false);
 expect(previewEmailActionAllowed(other,"STAFF","SEAT_BLOCK",true)).toBe(true);
 expect(previewEmailActionAllowed(other,"STAFF","REFUND_REQUEST",true)).toBe(true);
 for(const action of ["READ","BANK_RECEIPT_READ","BANK_RECEIPT_RECORD","BANK_RECEIPT_APPROVE","SEAT_UNBLOCK","AUDIT_READ"])expect(previewEmailActionAllowed(other,"STAFF",action,true)).toBe(true);
 for(const action of ["REFUND_RECORD","REFUND_APPROVE","SALES_CONTROL","ADMIN_MANAGE","PII_REVEAL","REFUND_EXECUTE","UNKNOWN"])expect(previewEmailActionAllowed(other,"STAFF",action,true)).toBe(false);
 for(const action of ["ADMIN_MANAGE","PII_REVEAL","REFUND_EXECUTE","UNKNOWN"])expect(previewEmailActionAllowed(c,"SUPER_ADMIN",action,true)).toBe(false);
 expect(previewEmailActionAllowed(c,"SUPER_ADMIN","BANK_RECEIPT_APPROVE",true)).toBe(true);
 expect(previewEmailActionAllowed(c,"SUPER_ADMIN","ADMIN_MANAGE",true)).toBe(false);
 expect(previewEmailOtpConfig({...e,NAZIR_PROTECTED_PHASE1_QA:"false"})).toBeNull();
});
it("authorizes email-verified staff for receipts and denies protected writes by role",async()=>{
 const email="staff@example.com";
 const runtime={...env,NAZIR_PHASE1_QA_ADMIN_EMAIL:"director@example.com",
  NAZIR_ADMIN_STRICT_MFA:"true",NAZIR_ADMIN_EMAIL_OTP_ENABLED:"true",
  NAZIR_ADMIN_MANAGED_EMAIL_ENABLED:"true",NAZIR_ADMIN_EMAIL_FROM:"auth@nazirticket.com",RESEND_API_KEY:"fake"};
 for(const [key,value] of Object.entries(runtime))vi.stubEnv(key,value);
 const token="a".repeat(43);
 let verified=true;
 const tx:SqlExecutor=async <T>(sql:string):Promise<T[]>=>{
  let rows:unknown[];
  if(sql.includes("SELECT admin_id FROM admin_sessions"))rows=[{admin_id:"staff"}];
  else if(sql.includes("FROM admins WHERE"))rows=[{id:"staff",email,name:"운영 담당자",role:"STAFF",is_active:true,password_hash:MANAGED_EMAIL_PASSWORD,mfa_secret_encrypted:null}];
  else if(sql.includes("AS idle_ms"))rows=[{id:"session",status:"ACTIVE",idle_ms:1000,absolute_ms:2000,mfa_verified_at:null}];
  else if(sql.includes(" AS ms"))rows=[{ms:1}];
  else if(sql.includes("preview_email_verified_at"))rows=[{verified}];
  else if(sql.includes("UPDATE admin_sessions"))rows=[];
  else throw Error("Unexpected query");
  return rows as T[];
 };
 try{
  const check=(action:string)=>requireAdminInTx(tx,token,action,"MFA_REQUIRED",true);
  await expect(check("BANK_RECEIPT_READ")).resolves.toMatchObject({role:"STAFF"});
  await expect(check("BANK_RECEIPT_APPROVE")).resolves.toMatchObject({role:"STAFF"});
  await expect(check("REFUND_RECORD")).rejects.toBeInstanceOf(AdminPermissionDenied);
  await expect(check("SALES_CONTROL")).rejects.toBeInstanceOf(AdminPermissionDenied);
  verified=false;
  await expect(check("BANK_RECEIPT_READ")).resolves.toBeNull();
 }finally{vi.unstubAllEnvs();}
});
it("production expiry uses only its own explicit cron secret and scope",()=>{
 const cron="c".repeat(43),e={...env,CRON_SECRET:cron,NAZIR_TRANSFER_EXPIRY_JOB_ENABLED:"true"};
 expect(operationalCronSecret(e)).toBe(cron);
 expect(expiryJobScope(e)).toBe("manual");
 expect(operationalCronSecret({...e,NAZIR_TRANSFER_EXPIRY_JOB_ENABLED:"false"})).toBeUndefined();
 expect(operationalCronSecret({...e,NAZIR_PROTECTED_PHASE1_QA:"false"})).toBeUndefined();
});
