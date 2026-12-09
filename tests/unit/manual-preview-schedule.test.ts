import {it,expect,vi} from "vitest";
import {handleManualPreviewSchedule} from "../../src/server/jobs/manual-preview-schedule";
const key="z".repeat(64);
const env={VERCEL_ENV:"preview",VERCEL_GIT_COMMIT_REF:"track-f/manual-transfer-launch",NAZIR_RUNTIME_ENV:"test",NAZIR_MANUAL_TRANSFER_DEV_ENABLED:"true",PAYMENT_PROVIDER:"manual_transfer",IDENTITY_PROVIDER:"kakao",DATABASE_URL:"postgresql://nazir_transfer_runtime:fixture@ep-wispy-sky-biuik48v.c-5.ap-southeast-1.aws.neon.tech/nazir_manual_transfer_test",NAZIR_TRANSFER_SCHEDULE_PATH_ENABLED:"true",NAZIR_TRANSFER_EXPIRY_JOB_ENABLED:"true",NAZIR_TRANSFER_SHEETS_ENABLED:"true",CRON_SECRET:key,NAZIR_TRANSFER_CRON_SECRET:key};
const req=(token=key)=>new Request("https://test.invalid/",{headers:{Authorization:"Bearer "+token}});
it("only exact isolated schedule can invoke either independent job",async()=>{
 const e=vi.fn(async()=>Response.json({scanned:0,expired:0,releasedSeats:0,alreadyEnded:0,notDue:0,needsReview:0,failed:0})),d=vi.fn(async()=>Response.json({claimed:1,sent:1,superseded:0,retry:0,dead:0,lostLease:0}));
 expect((await handleManualPreviewSchedule(req(),{...env,VERCEL_ENV:"production"},e,d)).status).toBe(503);
 expect((await handleManualPreviewSchedule(req("wrong"),env,e,d)).status).toBe(401);
 expect(e).not.toHaveBeenCalled();expect(d).not.toHaveBeenCalled();
 expect((await handleManualPreviewSchedule(req(),env,e,d)).status).toBe(200);
 expect(e).toHaveBeenCalledTimes(1);expect(d).toHaveBeenCalledTimes(1);
 expect((await handleManualPreviewSchedule(req(),{...env,NAZIR_TRANSFER_SHEETS_ENABLED:"false"},e,d)).status).toBe(200);
 expect(d).toHaveBeenCalledTimes(1);
 e.mockResolvedValueOnce(Response.json({error:"failed"},{status:500}));
 expect((await handleManualPreviewSchedule(req(),env,e,d)).status).toBe(500);
 expect(d).toHaveBeenCalledTimes(2);
});
