import {isValidToken} from "../lib/cookies";
import {requireAdminInTx} from "./session-store";
import {failure,response,token,unauthorized,unavailable} from "./auth-route";
import {readManualMirrorStatus} from "./manual-transfer-cash";
import type {TransferAdminDeps} from "./manual-transfer-route";
/** Same read/preview guard as the existing cash report, but only returns queue metadata. */
export async function handleBackupStatus(request:Request,deps:TransferAdminDeps):Promise<Response>{
  try {
    if(!deps.enabled()||!deps.allowPasswordOnly)return unavailable();
    const session=token(request);if(!isValidToken(session))return unauthorized();
    const data=await deps.tx(async tx=>{
      if(!await requireAdminInTx(tx,session,"BANK_RECEIPT_READ",deps.allowPasswordOnly,true))return null;
      const [clock]=await tx<{asOf:Date}>(`SELECT statement_timestamp() AS "asOf"`,[]);
      return {asOf:clock.asOf,mirror:await readManualMirrorStatus(tx)};
    });
    return data?response(data,200):unauthorized();
  } catch(e){return failure(e);}
}
