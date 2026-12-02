import {describe,expect,it,vi} from "vitest";
import {randomBytes} from "node:crypto";
import {provisionPrivatePreviewTestAdmin} from "../../src/server/admin/initial-provision";
const env={NAZIR_RUNTIME_ENV:"test",NAZIR_PRIVATE_OPS_ENABLED:"true",NAZIR_PRIVATE_ADMIN_BOOTSTRAP_ENABLED:"true",DATABASE_URL_UNPOOLED:"postgresql://test:fake@ep-test.neon.tech/nazir_preview_candidate_test",NAZIR_PRIVATE_OPS_DB_HOST:"ep-test.neon.tech",NAZIR_PRIVATE_OPS_DB_NAME:"nazir_preview_candidate_test",NAZIR_PRIVATE_ADMIN_BOOTSTRAP_DB:"nazir_preview_candidate_test"};
const input={email:"admin@example.test",name:"Test admin",password:"synthetic-password-only",secret:randomBytes(20),code:"123456"};
describe("private preview admin bootstrap",()=>{
 it.each([{NAZIR_RUNTIME_ENV:"production"},{VERCEL_ENV:"preview"},{NAZIR_PRIVATE_ADMIN_BOOTSTRAP_ENABLED:"false"},{NAZIR_PRIVATE_ADMIN_BOOTSTRAP_DB:"wrong_test"},{NAZIR_PRIVATE_OPS_ENABLED:"false"},{NAZIR_PRIVATE_OPS_DB_HOST:"wrong.neon.tech"}])("rejects unsafe config %j",async override=>{
  const tx=vi.fn();await expect(provisionPrivatePreviewTestAdmin(tx,{...env,...override},randomBytes(32),input)).rejects.toThrow();expect(tx).not.toHaveBeenCalled();
 });
 it("refuses non-synthetic account",async()=>{const tx=vi.fn();await expect(provisionPrivatePreviewTestAdmin(tx,env,randomBytes(32),{...input,email:"person@example.com"})).rejects.toThrow();expect(tx).not.toHaveBeenCalled();});
});
