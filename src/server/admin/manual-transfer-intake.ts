import type {SqlExecutor} from "../db/sql";
import {AppError} from "../lib/errors";
import {UUID} from "../payments/tx-common";
import {lockOrderForPayment} from "../payments/tx-common";

export type TransferIntakeKind="CANCELLATION"|"REFUND";
export interface TransferIntake {orderId:string;kind:TransferIntakeKind;receivedAt:string}
const invalid=()=>new AppError("VALIDATION_FAILED","취소·환불 접수 정보를 확인해 주세요.");
export function parseTransferIntake(value:unknown):TransferIntake{
 if(!value||typeof value!=="object"||Array.isArray(value))throw invalid();
 const o=value as Record<string,unknown>;
 if(Object.keys(o).sort().join(",")!=="kind,orderId,receivedAt"||typeof o.orderId!=="string"||!UUID.test(o.orderId)||(o.kind!=="CANCELLATION"&&o.kind!=="REFUND")||typeof o.receivedAt!=="string"||!Number.isFinite(Date.parse(o.receivedAt))||new Date(o.receivedAt).toISOString()!==o.receivedAt)throw invalid();
 return {orderId:o.orderId.toLowerCase(),kind:o.kind,receivedAt:o.receivedAt};
}
type IntakeRow={id:string;kind:TransferIntakeKind;receivedAt:string;recordedAt:Date};
/** Intake is an immutable record of a request only, never an approved refund or seat cancellation.
 * No financial amount, account data or free-form PII is accepted. Caller authorizes in same transaction. */
export async function recordTransferIntake(tx:SqlExecutor,adminId:string,value:unknown){
 const input=parseTransferIntake(value);
 if(!UUID.test(adminId))throw invalid();
 const [actor]=await tx<{id:string}>(`SELECT id FROM admins WHERE id=$1::uuid AND is_active=true FOR SHARE`,[adminId]);
 if(!actor)throw new AppError("NOT_FOUND","관리자를 확인할 수 없습니다.");
 const order=await lockOrderForPayment(tx,input.orderId);
 if(!order)throw new AppError("NOT_FOUND","주문을 찾을 수 없습니다.");
 const [valid]=await tx<{eligible:boolean}>(`SELECT (payment_mode='MANUAL_TRANSFER' AND $2::timestamptz>=created_at AND $2::timestamptz<=clock_timestamp()) AS eligible FROM orders WHERE id=$1::uuid`,[input.orderId,input.receivedAt]);
 if(!valid?.eligible)throw new AppError("INVALID_STATE_TRANSITION","계좌이체 주문 또는 접수 시각을 확인해 주세요.");
 const [existing]=await tx<{id:string}>(`SELECT id FROM admin_audit_logs WHERE target_type='ORDER' AND target_id=$1::uuid AND action='MANUAL_TRANSFER_REQUEST_RECEIVED' AND after_data->>'kind'=$2 AND after_data->>'receivedAt'=$3 LIMIT 1`,[input.orderId,input.kind,input.receivedAt]);
 if(existing)return {id:existing.id,changed:false};
 const [created]=await tx<{id:string}>(`INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,after_data) VALUES($1::uuid,'MANUAL_TRANSFER_REQUEST_RECEIVED','ORDER',$2::uuid,jsonb_build_object('kind',$3::text,'receivedAt',$4::text)) RETURNING id`,[adminId,input.orderId,input.kind,input.receivedAt]);
 if(!created)throw new Error("manual transfer intake not persisted");
 return {id:created.id,changed:true};
}
export async function listTransferIntakes(tx:SqlExecutor,orderId:string){
 const rows=await tx<IntakeRow>(`SELECT id,after_data->>'kind' AS kind,after_data->>'receivedAt' AS "receivedAt",created_at AS "recordedAt" FROM admin_audit_logs WHERE target_type='ORDER' AND target_id=$1::uuid AND action='MANUAL_TRANSFER_REQUEST_RECEIVED' ORDER BY created_at DESC,id DESC LIMIT 51`,[orderId]);
 return {items:rows.slice(0,50),hasMore:rows.length>50};
}
