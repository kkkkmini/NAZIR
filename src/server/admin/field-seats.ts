import { randomUUID } from "node:crypto";
import type { SqlExecutor } from "../db/sql";
import { AppError } from "../lib/errors";
import { encryptPii,decryptPii } from "../lib/crypto/pii";
import type { Keyring } from "../lib/secrets";
import { lockSeatsSorted } from "../booking/locks";
import { UUID } from "../payments/tx-common";

export type FieldKind="INVITATION"|"WALK_IN";
export type FieldInput={action:"INVITATION"|"WALK_IN"|"EDIT"|"RELEASE";sessionId:string;seatIds:string[];name:string;phone:string;memo:string;confirmed:boolean;amount:string};
const invalid=()=>new AppError("VALIDATION_FAILED","회차, 좌석, 관객 정보와 입금 확인을 확인해 주세요.");
const conflict=(message:string)=>new AppError("INVALID_STATE_TRANSITION",message);
const lowerUuid=(v:unknown):v is string=>typeof v==="string"&&UUID.test(v)&&v===v.toLowerCase();

export function parseFieldInput(raw:unknown):FieldInput {
 if(!raw||typeof raw!=="object"||Array.isArray(raw))throw invalid();
 const o=raw as Record<string,unknown>;
 if(Object.keys(o).some(k=>!["action","sessionId","seatIds","name","phone","memo","confirmed","amount"].includes(k)))throw invalid();
 if(o.action!=="INVITATION"&&o.action!=="WALK_IN"&&o.action!=="EDIT"&&o.action!=="RELEASE")throw invalid();
 if(!lowerUuid(o.sessionId)||!Array.isArray(o.seatIds)||o.seatIds.length<1||o.seatIds.length>10||!o.seatIds.every(lowerUuid)||new Set(o.seatIds).size!==o.seatIds.length)throw invalid();
 const text=(value:unknown,max:number)=>{if(value===undefined)return "";if(typeof value!=="string"||/[\x00-\x1f\x7f]/u.test(value)||value.length>max)throw invalid();return value.trim();};
 const name=text(o.name,100),phone=text(o.phone,30),memo=text(o.memo,200);
 if(o.action!=="RELEASE"&&!name)throw invalid();
 if(phone&&!/^[0-9+() -]{7,30}$/.test(phone))throw invalid();
 if(o.action==="WALK_IN"&&(o.confirmed!==true||typeof o.amount!=="string"||!/^\d{1,12}$/.test(o.amount)||BigInt(o.amount)<=BigInt(0)))throw invalid();
 return {action:o.action,sessionId:o.sessionId,seatIds:o.seatIds,name,phone,memo,confirmed:o.confirmed===true,amount:typeof o.amount==="string"?o.amount:"0"};
}

export function sameKstSalesDay(startsAt:string|Date,now:string|Date):boolean{
 const start=new Date(startsAt).getTime(),at=new Date(now).getTime();
 return Number.isFinite(start)&&Number.isFinite(at)&&at<start&&Math.floor((at+32400000)/86400000)===Math.floor((start+32400000)/86400000);
}

type FieldRow={id:string;field_kind:FieldKind|null;field_group_id:string|null;field_admitted_at:Date|null;reserve_release_eligible:boolean};
async function sessionPolicy(tx:SqlExecutor,id:string){
 const [s]=await tx<{starts_at:Date;now:Date;sales_status:string;show_status:string}>(`SELECT s.starts_at,clock_timestamp() AS now,s.sales_status,sh.status AS show_status FROM show_sessions s JOIN shows sh ON sh.id=s.show_id WHERE s.id=$1::uuid`,[id]);
 if(!s||s.show_status!=="PUBLISHED"||s.sales_status==="CANCELED"||s.now>=s.starts_at)throw conflict("공연이 취소되었거나 시작되어 좌석을 변경할 수 없습니다.");
 return s;
}

/** Authorized SUPER_ADMIN only, READ COMMITTED. The seat row serializes against all online hold creation.
 * Paid walk-in amounts represent actual operator-attested transfers, not a synthetic bank receipt.
 * Invitation release intentionally retains the physical BLOCKED state and original reserve eligibility.
 */
export async function changeFieldSeats(tx:SqlExecutor,adminId:string,keys:Keyring,input:FieldInput){
 const locked=await lockSeatsSorted(tx,input.seatIds);
 if(locked.length!==input.seatIds.length||locked.some(s=>s.showSessionId!==input.sessionId))throw conflict("선택한 회차의 좌석이 아닙니다.");
 const policy=await sessionPolicy(tx,input.sessionId);
 const rows=await tx<FieldRow>(`SELECT id,field_kind,field_group_id,field_admitted_at,reserve_release_eligible FROM session_seats WHERE id=ANY($1::uuid[]) ORDER BY id`,[input.seatIds]);
 if(rows.length!==locked.length)throw conflict("좌석 상태를 다시 확인해 주세요.");
 if(input.action==="EDIT"||input.action==="RELEASE"){
  if(rows.some(r=>r.field_kind!=="INVITATION"||r.field_admitted_at!==null)||new Set(rows.map(r=>r.field_group_id)).size!==1)throw conflict("입장하지 않은 같은 초청 그룹의 좌석만 변경할 수 있습니다.");
  if(input.action==="EDIT"){
   const all=await tx<{id:string}>(`SELECT id FROM session_seats WHERE show_session_id=$1::uuid AND field_group_id=$2::uuid`,[input.sessionId,rows[0].field_group_id]);
   if(all.length!==rows.length)throw conflict("정보 수정은 초청 그룹의 모든 좌석을 선택해야 합니다.");
  }
 }else{
  const holds=await tx(`SELECT id FROM seat_holds WHERE session_seat_id=ANY($1::uuid[]) AND status IN ('ACTIVE','CONFIRMING')`,[input.seatIds]);
  if(holds.length||rows.some(r=>r.field_kind!==null)||locked.some(s=>s.soldOrderItemId!==null||s.status==="SOLD"||(s.status!=="AVAILABLE"&&!(input.action==="INVITATION"&&rows.find(r=>r.id===s.id)?.reserve_release_eligible))))throw conflict("이미 판매·점유·배정되었거나 개방 승인되지 않은 좌석이 포함되어 있습니다.");
  if(input.action==="WALK_IN"){
   if(!sameKstSalesDay(policy.starts_at,policy.now))throw conflict("현장 판매는 해당 회차의 공연 당일, 시작 전까지만 가능합니다.");
   if(!input.confirmed||BigInt(input.amount)!==locked.reduce((n,s)=>n+s.price,BigInt(0))||locked.some(s=>s.price<=BigInt(0)))throw conflict("입금 확인 금액과 현재 좌석 가격이 일치하지 않습니다.");
  }
 }
 const group=rows[0]?.field_group_id??randomUUID();
 const name=input.action==="RELEASE"?null:encryptPii(keys,"session_seats.field_name",input.name);
 const phone=input.phone?encryptPii(keys,"session_seats.field_phone",input.phone):null;
 const memo=input.memo?encryptPii(keys,"session_seats.field_memo",input.memo):null;
 for(const s of locked){
  if(input.action==="RELEASE"){
   await tx(`UPDATE session_seats SET field_kind=NULL,field_group_id=NULL,field_name_encrypted=NULL,field_phone_encrypted=NULL,field_memo_encrypted=NULL,field_amount=NULL,field_created_at=NULL,field_admin_id=NULL,field_admitted_at=NULL,updated_at=clock_timestamp() WHERE id=$1::uuid RETURNING id`,[s.id]);
  }else if(input.action==="EDIT"){
   await tx(`UPDATE session_seats SET field_name_encrypted=$2,field_phone_encrypted=$3,field_memo_encrypted=$4,updated_at=clock_timestamp() WHERE id=$1::uuid RETURNING id`,[s.id,name,phone,memo]);
  }else{
   await tx(`UPDATE session_seats SET status='BLOCKED',field_kind=$2,field_group_id=$3::uuid,field_name_encrypted=$4,field_phone_encrypted=$5,field_memo_encrypted=$6,field_amount=$7::bigint,field_admin_id=$8::uuid,field_created_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1::uuid RETURNING id`,[s.id,input.action,group,name,phone,memo,input.action==="WALK_IN"?s.price.toString():"0",adminId]);
   if(s.status==="AVAILABLE")await tx(`INSERT INTO seat_status_logs(session_seat_id,from_status,to_status,actor_type,admin_id) VALUES($1::uuid,'AVAILABLE','BLOCKED','ADMIN',$2::uuid) RETURNING id`,[s.id,adminId]);
  }
  await tx(`INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,after_data) VALUES($1::uuid,$2,'SESSION_SEAT',$3::uuid,jsonb_build_object('groupId',$4::text,'sessionId',$5::text,'amount',$6::text)) RETURNING id`,[adminId,"FIELD_"+input.action,s.id,group,input.sessionId,input.action==="WALK_IN"?s.price.toString():"0"]);
 }
 return {groupId:group,seatIds:locked.map(s=>s.id),action:input.action};
}

export async function readFieldSeat(tx:SqlExecutor,keys:Keyring,sessionId:string,seatId:string){
 if(!lowerUuid(sessionId)||!lowerUuid(seatId))throw invalid();
 const [r]=await tx<{kind:FieldKind;groupId:string;name:string;phone:string|null;memo:string|null;adminName:string;createdAt:Date;admittedAt:Date|null}>(`SELECT ss.field_kind AS kind,ss.field_group_id AS "groupId",ss.field_name_encrypted AS name,ss.field_phone_encrypted AS phone,ss.field_memo_encrypted AS memo,a.name AS "adminName",ss.field_created_at AS "createdAt",ss.field_admitted_at AS "admittedAt" FROM session_seats ss JOIN admins a ON a.id=ss.field_admin_id WHERE ss.id=$1::uuid AND ss.show_session_id=$2::uuid AND ss.field_kind IS NOT NULL`,[seatId,sessionId]);
 if(!r)throw new AppError("NOT_FOUND","현장 배정 기록을 찾을 수 없습니다.");
 const seats=await tx<{id:string;label:string;amount:string;admittedAt:Date|null}>(`SELECT ss.id,coalesce(s.seat_label,s.row_label||'-'||s.seat_number::text) AS label,ss.field_amount::text AS amount,ss.field_admitted_at AS "admittedAt" FROM session_seats ss JOIN seats s ON s.id=ss.seat_id WHERE ss.show_session_id=$1::uuid AND ss.field_group_id=$2::uuid ORDER BY s.row_label,s.seat_number`,[sessionId,r.groupId]);
 return {...r,name:decryptPii(keys,"session_seats.field_name",r.name),phone:r.phone?decryptPii(keys,"session_seats.field_phone",r.phone):null,memo:r.memo?decryptPii(keys,"session_seats.field_memo",r.memo):null,seats,totalAmount:seats.reduce((n,s)=>n+BigInt(s.amount),BigInt(0)).toString()};
}
