import {protectedPhase1QaAllowed} from "../config/phase1-protected-qa";
import {manualTransferPreviewAllowed} from "../config/manual-transfer-preview";
import {AppError} from "../lib/errors";
import type {SqlExecutor} from "../db/sql";
export interface TransferContact {customerName:string;customerPhone:string;depositSenderName:string}
export function parseTransferContact(value:unknown):TransferContact{
 const fail=()=>new AppError("VALIDATION_FAILED","예매자 이름, 연락처, 입금자명을 확인해 주세요.");
 if(!value||typeof value!=="object"||Array.isArray(value))throw fail();
 const o=value as Record<string,unknown>;
 if(Object.keys(o).sort().join(",")!=="customerName,customerPhone,depositSenderName")throw fail();
 const name=(v:unknown)=>{if(typeof v!=="string"||/[\u0000-\u001f\u007f]/.test(v))throw fail();const x=v.normalize("NFKC").trim();if(x.length<1||x.length>100)throw fail();return x;};
 if(typeof o.customerPhone!=="string"||!/^[0-9 -]+$/.test(o.customerPhone))throw fail();
 const customerPhone=o.customerPhone.replace(/[ -]/g,"");
 if(!/^01[0-9]{8,9}$/.test(customerPhone))throw fail();
 return {customerName:name(o.customerName),customerPhone,depositSenderName:name(o.depositSenderName)};
}
export async function requireKakaoBookingIdentity(tx:SqlExecutor,session:{identity_subject_id:string;identity_verification_id:string}){
 const [r]=await tx<{ok:boolean}>(`SELECT EXISTS(SELECT 1 FROM identity_subjects s JOIN identity_verifications v ON v.identity_subject_id=s.id WHERE s.id=$1::uuid AND v.id=$2::uuid AND s.subject_key_type='KAKAO' AND s.erased_at IS NULL AND v.provider='KAKAO' AND v.status='CONSUMED') AS ok`,[session.identity_subject_id,session.identity_verification_id]);
 if(!r?.ok)throw new AppError("IDENTITY_VERIFICATION_FAILED","카카오 계정 인증이 필요합니다.");
}
export function manualTransferDevEnabled(env:Record<string,string|undefined>):boolean{
 if(env.VERCEL||env.VERCEL_ENV)return manualTransferPreviewAllowed(env)||protectedPhase1QaAllowed(env);
 return env.NAZIR_MANUAL_TRANSFER_DEV_ENABLED==="true"&&!env.VERCEL&&!env.VERCEL_ENV&&(env.NAZIR_RUNTIME_ENV==="local"||env.NAZIR_RUNTIME_ENV==="test");
}
