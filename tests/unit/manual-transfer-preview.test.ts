import {expect,it} from "vitest";
import {loadRuntimeConfig} from "../../src/server/config/runtime-config";
import {manualTransferPreviewAllowed,MANUAL_TRANSFER_DB_HOST,MANUAL_TRANSFER_BRANCH} from "../../src/server/config/manual-transfer-preview";
import {expiryJobScope,operationalCronSecret,manualJobMonitoringEnabled} from "../../src/server/jobs/manual-job-config";
import {manualTransferDevEnabled} from "../../src/server/booking/manual-transfer-customer";
const env={VERCEL:"1",VERCEL_ENV:"preview",VERCEL_GIT_COMMIT_REF:MANUAL_TRANSFER_BRANCH,NAZIR_RUNTIME_ENV:"test",NAZIR_MANUAL_TRANSFER_DEV_ENABLED:"true",PAYMENT_PROVIDER:"manual_transfer",IDENTITY_PROVIDER:"kakao",DATABASE_URL:`postgresql://nazir_transfer_runtime:fake@${MANUAL_TRANSFER_DB_HOST}/nazir_manual_transfer_test`};
it("permits exactly the isolated manual Preview, no mock or PG",()=>{expect(manualTransferPreviewAllowed(env)).toBe(true);expect(manualTransferDevEnabled(env)).toBe(true);expect(loadRuntimeConfig(env)).toMatchObject({payment:{kind:"manual_transfer",methods:{enabled:[]}},identity:{kind:"kakao"},mockControlRoutesEnabled:false});});
it("rejects old database, owner role, legacy providers, direct connection and other environments",()=>{for(const changes of [{DATABASE_URL:"postgresql://nazir_ops_runtime:fake@old.neon.tech/nazir_ops_preview_test"},{DATABASE_URL:env.DATABASE_URL.replace("nazir_transfer_runtime","nazir_transfer_owner")},{PAYMENT_PROVIDER:"toss"},{IDENTITY_PROVIDER:"mock"},{DATABASE_URL_UNPOOLED:env.DATABASE_URL},{NAZIR_MANUAL_TRANSFER_DEV_ENABLED:"false"}]){expect(manualTransferPreviewAllowed({...env,...changes})).toBe(false);expect(()=>loadRuntimeConfig({...env,...changes})).toThrow();}expect(manualTransferDevEnabled({...env,VERCEL_ENV:"production"})).toBe(false);expect(manualTransferDevEnabled({...env,VERCEL_GIT_COMMIT_REF:"other"})).toBe(false);});

it("manual scheduler never inherits a legacy credential or activates by default",()=>{
 const legacy="l".repeat(40),dedicated="d".repeat(40),m={...env,CRON_SECRET:legacy};
 expect(operationalCronSecret(m)).toBeUndefined();expect(expiryJobScope(m)).toBe("disabled");
 expect(operationalCronSecret({...m,NAZIR_TRANSFER_CRON_SECRET:legacy})).toBeUndefined();
 expect(operationalCronSecret({...m,NAZIR_TRANSFER_CRON_SECRET:dedicated})).toBe(dedicated);
 expect(expiryJobScope({...m,NAZIR_TRANSFER_EXPIRY_JOB_ENABLED:"true"})).toBe("manual");
 expect(operationalCronSecret({...m,VERCEL_GIT_COMMIT_REF:"main",NAZIR_TRANSFER_CRON_SECRET:dedicated})).toBeUndefined();
 expect(expiryJobScope({...m,VERCEL_ENV:"production",NAZIR_TRANSFER_EXPIRY_JOB_ENABLED:"true"})).toBe("disabled");
 expect(manualJobMonitoringEnabled({...m,NAZIR_JOB_MONITOR_ENABLED:"true"})).toBe(false);
 expect(manualJobMonitoringEnabled({...m,NAZIR_TRANSFER_JOB_MONITOR_ENABLED:"true"})).toBe(true);
 expect(operationalCronSecret({CRON_SECRET:legacy})).toBe(legacy);expect(expiryJobScope({})).toBe("all");
});

it("the scheduled path accepts only an explicit matching isolated credential",()=>{
 const key="n".repeat(64),other="o".repeat(64),m={...env,NAZIR_TRANSFER_SCHEDULE_PATH_ENABLED:"true",CRON_SECRET:key,NAZIR_TRANSFER_CRON_SECRET:key,NAZIR_TRANSFER_EXPIRY_JOB_ENABLED:"true"};
 expect(operationalCronSecret(m)).toBe(key);expect(expiryJobScope(m)).toBe("manual");
 expect(operationalCronSecret({...m,NAZIR_TRANSFER_SCHEDULE_PATH_ENABLED:"false"})).toBeUndefined();
 expect(operationalCronSecret({...m,NAZIR_TRANSFER_CRON_SECRET:other})).toBeUndefined();
 expect(operationalCronSecret({...m,NAZIR_TRANSFER_CRON_SECRET:undefined})).toBeUndefined();
 expect(expiryJobScope({...m,NAZIR_TRANSFER_EXPIRY_JOB_ENABLED:"false"})).toBe("disabled");
 for(const bad of [{VERCEL_ENV:"production"},{VERCEL_GIT_COMMIT_REF:"main"},{DATABASE_URL:env.DATABASE_URL.replace("nazir_transfer_runtime","nazir_transfer_owner")}])expect(operationalCronSecret({...m,...bad})).toBeUndefined();
});
