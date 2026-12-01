import type {SqlExecutor} from "../db/sql";
import type {Keyring} from "../lib/secrets";
import {decryptPii} from "../lib/crypto/pii";
import {AppError} from "../lib/errors";
import {requireAdminInTx,type AdminAuthDeps} from "./session-store";
import {UUID} from "./queries";
const reasons=["CUSTOMER_CONTACT","BOOKING_VERIFICATION","REFUND_SUPPORT"] as const;
type Reason=typeof reasons[number];
type Field="customerName"|"customerPhone";
export function parsePiiReveal(value:unknown):{field:Field;reason:Reason}{
 const invalid=()=>new AppError("VALIDATION_FAILED","개인정보 열람 요청이 올바르지 않습니다.");
 if(!value||typeof value!=="object"||Array.isArray(value)||Object.keys(value).length!==2)throw invalid();
 const {field,reason}=value as Record<string,unknown>;
 if(field!=="customerName"&&field!=="customerPhone"||!reasons.includes(reason as Reason))throw invalid();
 return {field,reason:reason as Reason};
}
/** Exactly one field per request, MFA-authenticated SUPER_ADMIN, no raw data in audit.
 * The response is released only after the transaction/audit commits.
 */
export async function revealOrderPii(deps:AdminAuthDeps,sessionToken:string|null,id:string,input:unknown,keys:()=>Keyring){
 if(!UUID.test(id))throw new AppError("VALIDATION_FAILED","주문 식별자가 올바르지 않습니다.");
 const {field,reason}=parsePiiReveal(input);
 return deps.tx(async(tx:SqlExecutor)=>{
  const a=await requireAdminInTx(tx,sessionToken,"PII_REVEAL",deps.allowPasswordOnly,true);
  if(!a)return null;
  const [row]=await tx<{stored:unknown}>(field==="customerName"?"SELECT customer_name AS stored FROM orders WHERE id=$1::uuid FOR SHARE":"SELECT customer_phone AS stored FROM orders WHERE id=$1::uuid FOR SHARE",[id]);
  if(!row||row.stored===null)throw new AppError("NOT_FOUND","열람할 수 있는 개인정보가 없습니다.");
  const value=decryptPii(keys(),field==="customerName"?"orders.customer_name":"orders.customer_phone",row.stored);
  await tx("INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,evidence_note,after_data) VALUES($1::uuid,'PII_REVEAL','ORDER',$2::uuid,$3,jsonb_build_object('field',$4::text)) RETURNING id",[a.id,id,reason,field]);
  return {field,value};
 });
}
