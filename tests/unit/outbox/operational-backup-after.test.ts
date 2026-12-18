import {beforeEach,describe,expect,it,vi} from "vitest";
const {after,enabled,sync}=vi.hoisted(()=>({after:vi.fn(),enabled:vi.fn(),sync:vi.fn()}));
vi.mock("server-only",()=>({}));
vi.mock("next/server",()=>({after}));
vi.mock("../../../src/server/outbox/operational-backup-worker",()=>({backupEnabled:enabled,syncOperationalBackup:sync}));
import {withOperationalBackup} from "../../../src/server/outbox/operational-backup-after";
describe("operational backup after mutation",()=>{
 beforeEach(()=>{vi.resetAllMocks();enabled.mockReturnValue(true);});
 it("preserves response and schedules backup only after successful handler",async()=>{
  const response=Response.json({ok:true},{status:201});
  expect(await withOperationalBackup(Promise.resolve(response))).toBe(response);
  expect(after).toHaveBeenCalledTimes(1);expect(sync).not.toHaveBeenCalled();
  await after.mock.calls[0][0]();expect(sync).toHaveBeenCalledTimes(1);
 });
 it("does not schedule rejected or disabled operations",async()=>{
  await withOperationalBackup(Promise.resolve(new Response(null,{status:409})));
  enabled.mockReturnValue(false);
  await withOperationalBackup(Promise.resolve(new Response(null,{status:201})));
  expect(after).not.toHaveBeenCalled();
 });
 it("does not throw on provider failure",async()=>{
  sync.mockRejectedValue(new Error("secret must not be logged"));
  const log=vi.spyOn(console,"error").mockImplementation(()=>{});
  await withOperationalBackup(Promise.resolve(new Response(null,{status:201})));
  await expect(after.mock.calls[0][0]()).resolves.toBeUndefined();
  expect(log).toHaveBeenCalledWith("BACKUP_SYNC_FAILED","PROVIDER_OR_DATABASE");log.mockRestore();
 });
});
