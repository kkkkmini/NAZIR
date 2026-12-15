import { expect, it } from "vitest";
import { protectedPhase1QaAllowed, PHASE1_BRANCH, PHASE1_DATABASE_HOST } from "../../src/server/config/phase1-protected-qa";
import { loadRuntimeConfig } from "../../src/server/config/runtime-config";
import { manualTransferDevEnabled } from "../../src/server/booking/manual-transfer-customer";
import { previewEmailOtpConfig, resolvePreviewEmailOtp, previewEmailActionAllowed, managedAccountsEnabled } from "../../src/server/admin/preview-email-otp";
import { resolveAdminAccess } from "../../src/server/admin/auth-access";
import { operationalCronSecret, expiryJobScope } from "../../src/server/jobs/manual-job-config";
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
it("restricts protected QA email OTP to the enrolled mailbox and selected test operations",()=>{
 const e={...env,NAZIR_PHASE1_QA_ADMIN_EMAIL:"operator@example.com",NAZIR_ADMIN_STRICT_MFA:"true",NAZIR_ADMIN_EMAIL_OTP_ENABLED:"true",RESEND_API_KEY:"fake",NAZIR_ADMIN_EMAIL_FROM:"auth@nazirticket.com",NAZIR_ADMIN_PROFILE_EDIT_ENABLED:"true",NAZIR_ADMIN_MANAGED_EMAIL_ENABLED:"true"};
 expect(resolveAdminAccess(env,true)).toBe(false);
 expect(resolveAdminAccess(e,false)).toBe(false);
 expect(resolveAdminAccess(e,true)).toBe("MFA_REQUIRED");
 const c=previewEmailOtpConfig(e)!;
 expect(c).toMatchObject({account:"operator@example.com",managed:true,protectedQa:true});
 expect(resolvePreviewEmailOtp(e,"other@example.com")).toBeNull();
 expect(managedAccountsEnabled(e)).toBe(false);
 expect(previewEmailActionAllowed(c,"SUPER_ADMIN","BANK_RECEIPT_APPROVE",true)).toBe(true);
 expect(previewEmailActionAllowed(c,"SUPER_ADMIN","ADMIN_MANAGE",true)).toBe(false);
 expect(previewEmailOtpConfig({...e,NAZIR_PROTECTED_PHASE1_QA:"false"})).toBeNull();
});
it("production expiry uses only its own explicit cron secret and scope",()=>{
 const cron="c".repeat(43),e={...env,CRON_SECRET:cron,NAZIR_TRANSFER_EXPIRY_JOB_ENABLED:"true"};
 expect(operationalCronSecret(e)).toBe(cron);
 expect(expiryJobScope(e)).toBe("manual");
 expect(operationalCronSecret({...e,NAZIR_TRANSFER_EXPIRY_JOB_ENABLED:"false"})).toBeUndefined();
 expect(operationalCronSecret({...e,NAZIR_PROTECTED_PHASE1_QA:"false"})).toBeUndefined();
});
