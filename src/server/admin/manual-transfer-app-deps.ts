import "server-only";
import {adminRouteDeps} from "./app-deps";
import {manualTransferDevEnabled} from "../booking/manual-transfer-customer";
import {bookingTxDeps} from "../booking/app-deps";
import {runBookingTx} from "../booking/tx";
import {loadKeyring} from "../lib/secrets";
import type {TransferAdminDeps} from "./manual-transfer-route";
export function transferAdminDeps(request:Request):TransferAdminDeps{
 return {...adminRouteDeps(request),enabled:()=>manualTransferDevEnabled(process.env),accountAlias:()=>"test-account",piiKeys:()=>loadKeyring(process.env,"NAZIR_PII_ENC"),tx:fn=>runBookingTx(bookingTxDeps(),{name:"admin.transfer",fn})};
}
