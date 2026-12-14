"use client";
import {useState} from "react";
import {adminClient} from "../api/client";
import type {AdminSeat} from "../api/types";
import {formatSessionTime,formatWon,formatDateTime} from "../model/format";
import {seatName} from "../model/seats";
import {useAsync,useMutation} from "../ui/hooks";
import {ConfirmDialog,ErrorState,LoadingBlock} from "../ui/primitives";

export type FieldAction="INVITATION"|"WALK_IN"|"EDIT"|"RELEASE";
type Detail={kind:"INVITATION"|"WALK_IN";groupId:string;name:string;phone:string|null;memo:string|null;adminName:string;createdAt:string;admittedAt:string|null;seats:{id:string;label:string;amount:string;admittedAt:string|null}[];totalAmount:string};
const detail=(sessionId:string,seatId:string)=>adminClient().request<Detail>(`/admin/manual-transfer/field-seats?sessionId=${encodeURIComponent(sessionId)}&seatId=${encodeURIComponent(seatId)}`);
export function canWalkInToday(startsAt:string,serverNow?:string){
 if(!serverNow)return false;
 const s=Date.parse(startsAt),n=Date.parse(serverNow);
 return Number.isFinite(s)&&Number.isFinite(n)&&n<s&&Math.floor((n+32400000)/86400000)===Math.floor((s+32400000)/86400000);
}

export function FieldAllocationInfo({seat,sessionId,allowed,version}:{seat:AdminSeat;sessionId:string;allowed:boolean;version:number|null}){
 const r=useAsync(()=>allowed?detail(sessionId,seat.id):Promise.resolve(null),[sessionId,seat.id,allowed,version]);
 const invite=seat.fieldKind==="INVITATION";
 return <section className="adm-panel">
  <div className="adm-panel-head"><h2>{seatName(seat)}</h2><span className="adm-spacer"/><span className="adm-row" style={{gap:6,fontSize:12.5}}><span className="adm-swatch adm-vseat" data-view={invite?"INVITATION":"SOLD"}/>{invite?"초청석":"현장 판매"}</span></div>
  <div className="adm-panel-body">{!allowed?<p className="muted">최고 관리자만 배정 정보를 확인할 수 있습니다.</p>:r.status==="error"?<ErrorState error={r.error} onRetry={r.reload}/>:!r.data?<LoadingBlock label="배정 정보 확인 중…"/>:<dl className="adm-dl">
   <dt>{invite?"초청 관객":"예매자"}</dt><dd>{r.data.name}</dd>
   <dt>배정 좌석</dt><dd>{r.data.seats.map(s=>s.label).join(", ")} · {r.data.seats.length}석</dd>
   <dt>연락처</dt><dd>{r.data.phone||"—"}</dd>
   {r.data.memo&&<><dt>메모</dt><dd>{r.data.memo}</dd></>}
   <dt>금액</dt><dd>{formatWon(r.data.totalAmount)}</dd>
   <dt>등록 관리자</dt><dd>{r.data.adminName}</dd>
   <dt>등록 일시</dt><dd>{formatDateTime(r.data.createdAt,true)}</dd>
   <dt>입장</dt><dd>{r.data.seats.filter(s=>s.admittedAt).length} / {r.data.seats.length}명</dd>
  </dl>}</div>
 </section>;
}

export function FieldAllocationDialog({action,sessionId,startsAt,seats,disabled,onClose,onDone}:{action:FieldAction;sessionId:string;startsAt:string;seats:AdminSeat[];disabled:boolean;onClose:()=>void;onDone:()=>void}){
 const initial=useAsync(()=>action==="EDIT"?detail(sessionId,seats[0]?.id??""):Promise.resolve(null),[action,sessionId,seats[0]?.id]);
 if(action==="EDIT"&&initial.status!=="ready")return <ConfirmDialog title="초청 정보 수정" confirmLabel="저장" busy={false} confirmDisabled onConfirm={()=>{}} onClose={onClose}>{initial.status==="error"?<ErrorState error={initial.error} onRetry={initial.reload}/>:<LoadingBlock/>}</ConfirmDialog>;
 return <FieldForm action={action} sessionId={sessionId} startsAt={startsAt} seats={seats} disabled={disabled} onClose={onClose} onDone={onDone} initial={initial.data}/>;
}

function FieldForm({action,sessionId,startsAt,seats,disabled,onClose,onDone,initial}:{action:FieldAction;sessionId:string;startsAt:string;seats:AdminSeat[];disabled:boolean;onClose:()=>void;onDone:()=>void;initial:Detail|null}){
 const [name,setName]=useState(initial?.name??"");
 const [phone,setPhone]=useState(initial?.phone??"");
 const [memo,setMemo]=useState(initial?.memo??"");
 const [confirmed,setConfirmed]=useState(false);
 const amount=action==="WALK_IN"?seats.reduce((n,s)=>n+BigInt(s.price),0n).toString():"0";
 const labels=seats.map(seatName);
 const m=useMutation(()=>adminClient().request("/admin/manual-transfer/field-seats",{method:"POST",body:{action,sessionId,seatIds:seats.map(s=>s.id),name,phone,memo,confirmed,amount}}));
 const title=action==="INVITATION"?"초청석 배정":action==="WALK_IN"?"현장 판매 등록":action==="EDIT"?"초청 정보 수정":"초청석 해제";
 const release=action==="RELEASE",sale=action==="WALK_IN";
 return <ConfirmDialog title={title} description={formatSessionTime(startsAt)} confirmLabel={release?"배정 해제":sale?"판매 등록":action==="EDIT"?"저장":"배정 완료"} tone={release?"danger":"primary"} busy={m.busy} error={m.error} confirmDisabled={disabled||(!release&&!name.trim())||(sale&&!confirmed)} onClose={onClose} onConfirm={async()=>{if(disabled)return;const r=await m.run();if(r.ok)onDone();}}>
  <div className="adm-field-allocation-summary"><span>{labels.join(", ")}</span><b>{seats.length}석</b></div>
  {release?<p className="adm-hint">해제한 좌석은 판매 차단 상태로 유지됩니다. 필요할 때 판매 개방을 별도로 진행하세요.</p>:<>
   <div className="adm-field"><label htmlFor="adm-field-guest-name">{sale?"예매자":"초청 관객"} 이름</label><input id="adm-field-guest-name" className="adm-input" maxLength={100} value={name} onChange={e=>setName(e.target.value)} autoComplete="off" placeholder="이름 입력"/></div>
   <div className="adm-field"><label htmlFor="adm-field-guest-phone">연락처 <span className="muted">(선택)</span></label><input id="adm-field-guest-phone" className="adm-input" inputMode="tel" maxLength={30} value={phone} onChange={e=>setPhone(e.target.value)} autoComplete="off" placeholder="010-0000-0000"/></div>
   {!sale&&<div className="adm-field"><label htmlFor="adm-field-guest-memo">메모 <span className="muted">(선택)</span></label><input id="adm-field-guest-memo" className="adm-input" maxLength={200} value={memo} onChange={e=>setMemo(e.target.value)} placeholder="담당 제작진 등"/></div>}
   {sale&&<><div className="adm-field-allocation-total"><span>총 입금 금액</span><strong>{formatWon(amount)}</strong></div><label className="adm-field-allocation-check"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> 실제 계좌 입금을 확인했습니다.</label><p className="adm-hint">등록 시 좌석을 다시 검증합니다. 온라인 예매와 겹친 경우 판매가 거절될 수 있습니다.</p></>}
  </>}
 </ConfirmDialog>;
}
