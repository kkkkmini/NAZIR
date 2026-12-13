"use client";

import { useAdminApi, useOps } from "../api/context";
import { ActivityView, SettingsTabs } from "../settings/ops-settings";
import Link from "../ui/link";
import { useEffect, useRef, useState } from "react";
import { useSettingsDirectory } from "../settings/directory";
import { PAGE_SIZE_DEFAULT } from "../api/endpoints";
import { SearchField } from "../orders/search-ui";
import { withFrom } from "../model/back";
import { formatDateTime } from "../model/format";
import { AUDIT_ACTION, SALES_STATUS, SEAT_STATUS, labelOf, textOf } from "../model/labels";
import { useAdminSession } from "../shell/session";
import { useAsync } from "../ui/hooks";
import { Callout, EmptyState, ErrorState, PageHeader } from "../ui/primitives";
import { parseOffset, useQueryState } from "../ui/query-state";

const TARGET_LABEL: Record<string, string> = {
  ADMIN: "관리자 계정",
  ADMIN_SESSION: "관리자 세션",
  ORDER: "주문",
  REFUND: "환불",
  BANK_RECEIPT:"입금 증빙",
  SHOW_SESSION:"공연 회차",
  REVIEW_CASE: "확인 필요 사안",
  SESSION_SEAT: "회차 좌석",
  OUTBOX_EVENT: "연동 이벤트",
};

function targetHref(type: string, id: string | null): string | undefined {
  if(!id)return undefined;
  if (type === "SHOW_SESSION") return `/admin/seats?session=${id}`;
  if (type === "ORDER") return `/admin/orders/${id}`;
  if (type === "REVIEW_CASE") return `/admin/review-cases/${id}`;
  return undefined;
}

/**
 * 감사 로그 (GET /admin/audit-logs — SUPER_ADMIN 전용, AUDIT_READ).
 * 서버는 메타데이터만 돌려준다(사유·변경 전후 값은 응답에 없음).
 */
export function AuditLogView({embedded=false}:{embedded?:boolean}={}) {
  return useOps() ? <ActivityView /> : <LiveAuditLogView embedded={embedded} />;
}

function LiveAuditLogView({embedded}:{embedded:boolean}) {
  const api = useAdminApi();
  const { can } = useAdminSession();
  const url = useQueryState();
  const [local,setLocal]=useState<Record<string,string>>({days:"7"});
  const qs=embedded?{
    get:(key:string)=>local[key]??"",
    set:(patch:Record<string,string|number|null|undefined>,resetOffset=true)=>setLocal(prev=>{
      const next={...prev};
      for(const [k,v] of Object.entries(patch)){if(v==null||v==="")delete next[k];else next[k]=String(v);}
      if(resetOffset&&!("offset" in patch))delete next.offset;
      return next;
    }),
    key:new URLSearchParams(local).toString()
  }:url;
  const offset = parseOffset(qs.get("offset"));
  const adminId = qs.get("adminId");
  const targetId = qs.get("targetId");
  const action = qs.get("action");
  const query=qs.get("q");
  const allowed = can("AUDIT_READ");
  const directory=useSettingsDirectory(allowed);
  const daysRaw=qs.get("days");
  const days=["1","7","30","90"].includes(daysRaw)?Number(daysRaw):null;
  const list = useAsync(
    () => (allowed ? api.auditLogs({ limit: PAGE_SIZE_DEFAULT, offset, adminId, targetId, action,q:query,days }) : Promise.resolve(null)),
    [allowed, offset, adminId, targetId, action,query,days],
  );

  const [draft,setDraft]=useState(query);
  const [searchOpen,setSearchOpen]=useState(!!query);
  const recordsRef=useRef<HTMLDivElement>(null);
  useEffect(()=>{if(recordsRef.current)recordsRef.current.scrollTop=0;},[offset,adminId,targetId,action,query,days]);
  const hasFilters=!!adminId||!!action||!!targetId||!!query||daysRaw!==(embedded?"7":"");
  function reset(){setDraft("");setSearchOpen(false);qs.set({days:embedded?"7":null,adminId:null,targetId:null,action:null,q:null,offset:null});}
  function submit(){qs.set({q:draft.trim()||null,offset:null});}

  if (!allowed) {
    return (
      <>
        {!embedded&&<><PageHeader title="작업 기록" /><SettingsTabs /></>}
        <Callout tone="amber" title="최고 관리자만 볼 수 있습니다.">
          감사 로그 조회 권한(AUDIT_READ)은 최고 관리자에게만 있습니다. 필요한 경우 최고 관리자에게 요청하세요.
        </Callout>
      </>
    );
  }

  return (
    <>
      {!embedded&&<><PageHeader title="작업 기록" actions={<button type="button" className="adm-btn" onClick={list.reload}>새로고침</button>} /><SettingsTabs /></>}
      <div className="adm-settings-audit" data-embedded={embedded}>
      <div className="adm-settings-auditTop">
        <div className="adm-settings-auditHeading">
          {embedded&&<h3>작업 기록</h3>}
          <div className="adm-settings-auditActions">
            {hasFilters&&<button className="adm-settings-auditReset" type="button" onClick={reset}>초기화</button>}
            <button type="button" className="adm-settings-auditIcon" aria-label={searchOpen?"검색 닫기":"기록 검색"} aria-expanded={searchOpen} onClick={()=>{if(searchOpen){setDraft("");qs.set({q:null});}setSearchOpen(v=>!v);}}><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></svg></button>
            <button type="button" className="adm-settings-auditIcon" aria-label="작업 기록 새로고침" title="새로고침" onClick={()=>{list.reload();directory.reload();}}><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2 6M20 4v7h-7"/></svg></button>
          </div>
        </div>
        {searchOpen&&<div className="adm-settings-auditSearch"><SearchField label="작업 기록 검색" placeholder="예매번호, 작업 내용 검색" value={draft} onChange={v=>setDraft(v.slice(0,60))} onSubmit={submit} onClear={()=>{setDraft("");qs.set({q:null});}}><button type="submit" className="adm-settings-searchSubmit" aria-label="검색 실행">검색</button></SearchField></div>}
        {targetId&&<button type="button" className="adm-settings-auditReset" onClick={()=>qs.set({targetId:null})}>대상 필터 해제 ×</button>}
      </div>
      <div className="adm-settings-auditRecords" ref={recordsRef} tabIndex={0} aria-label="작업 기록 목록">
          <div className="adm-settings-auditTableWrap">
            <table className="adm-settings-auditTable" aria-busy={list.status==="loading"}>
              <thead>
                <tr>
                  <th scope="col"><HeaderFilter label="시각" value={daysRaw} active={daysRaw!==(embedded?"7":"")} onChange={v=>qs.set({days:v||null})} options={[{value:"",label:"전체 기간"},{value:"1",label:"오늘"},{value:"7",label:"최근 7일"},{value:"30",label:"최근 30일"},{value:"90",label:"최근 90일"}]}/></th>
                  <th scope="col"><HeaderFilter label="처리자" value={adminId} active={!!adminId} onChange={v=>qs.set({adminId:v||null})} options={[{value:"",label:"모든 처리자"},...((adminId&&!directory.data?.items.some(x=>x.id===adminId))?[{value:adminId,label:"선택된 처리자"}]:[]),...(directory.data?.items??[]).map(x=>({value:x.id,label:x.name+(x.active?"":" (비활성)")}))]}/></th>
                  <th scope="col"><HeaderFilter label="작업" value={action} active={!!action} onChange={v=>qs.set({action:v||null})} options={[{value:"",label:"모든 작업"},...Object.entries(AUDIT_ACTION).map(([value,label])=>({value,label}))]}/></th>
                  <th scope="col">내용</th>
                </tr>
              </thead>
              <tbody>
                {list.status==="error"?<tr><td colSpan={4}><ErrorState error={list.error} onRetry={list.reload}/></td></tr>:list.status==="loading"||!list.data?Array.from({length:6},(_,i)=><tr key={"loading-"+i}>{Array.from({length:4},(_,c)=><td key={c}><div className="adm-skeleton" style={{width: (50+(i*7+c*13)%40)+"%"}}/></td>)}</tr>):list.data.items.length===0?<tr><td colSpan={4}><EmptyState title="조건에 맞는 기록이 없습니다"/></td></tr>:list.data.items.map((r) => (
                  <tr key={r.id}>
                    <td className="time" data-label="시각">{formatDateTime(r.createdAt).slice(5)}</td>
                    <td data-label="처리자">{r.adminName??(r.adminId?"관리자":"시스템")}</td>
                    <td className="adm-card-title">{AUDIT_ACTION[r.action]??"기타 작업"}</td>
                    <td data-label="내용"><div className="adm-settings-auditTarget">{r.action==="ADMIN_LOGIN"?"로그인 성공":r.action==="ADMIN_LOGOUT"?"로그아웃 완료":r.orderId&&r.orderNumber?<Link className="adm-link mono" href={withFrom(`/admin/orders/${r.orderId}`,`/admin/audit${qs.key?"?"+qs.key:""}`)}>{r.orderNumber}</Link>:r.seatLabel??(targetHref(r.targetType,r.targetId)?<Link className="adm-link" href={targetHref(r.targetType,r.targetId)!}>{textOf(TARGET_LABEL,r.targetType)}</Link>:textOf(TARGET_LABEL,r.targetType))}</div>{(r.beforeStatus||r.afterStatus)&&<div className="muted">{r.beforeStatus||r.afterStatus?`${labelOf(r.action==="MANUAL_SALES_CONTROL"?SALES_STATUS:SEAT_STATUS,r.beforeStatus).label} → ${labelOf(r.action==="MANUAL_SALES_CONTROL"?SALES_STATUS:SEAT_STATUS,r.afterStatus).label}`:"—"}</div>}{r.reason&&<div className="adm-settings-auditReason">{r.reason}</div>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
      </div>
      <div className="adm-settings-auditFooter">
        <span className="adm-settings-auditRange">{list.status==="ready"&&list.data?(list.data.items.length?offset+1+"–"+(offset+list.data.items.length):"0건"):list.status==="loading"?"조회 중…":""}</span>
        <nav className="adm-settings-auditPages" aria-label="작업 기록 페이지">
          <button type="button" aria-label="이전 페이지" disabled={offset===0||list.status==="loading"} onClick={()=>qs.set({offset:Math.max(0,offset-PAGE_SIZE_DEFAULT)||null},false)}><svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m12 5-5 5 5 5"/></svg></button>
          <span aria-label="현재 페이지">{Math.floor(offset/PAGE_SIZE_DEFAULT)+1}</span>
          <button type="button" aria-label="다음 페이지" disabled={list.status!=="ready"||!list.data?.hasMore||offset+PAGE_SIZE_DEFAULT>10000} onClick={()=>qs.set({offset:offset+PAGE_SIZE_DEFAULT},false)}><svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m8 5 5 5-5 5"/></svg></button>
        </nav>
      </div>
      {directory.status==="error"&&<p className="adm-settings-note" role="status">처리자 목록을 불러오지 못했습니다. 새로고침으로 다시 조회할 수 있습니다.</p>}
      </div>
    </>
  );
}

/** Use native option menu so sticky table headers never clip the menu inside the scroll surface. */
function HeaderFilter({label,value,active,onChange,options}:{label:string;value:string;active:boolean;onChange:(value:string)=>void;options:{value:string;label:string}[]}){
 const selected=options.find(o=>o.value===value)?.label??label;
 return <div className="adm-settings-headerFilter" data-active={active||undefined}>
   <span className="adm-settings-headerFilterText"><span>{label}</span>{(value||label==="시각")&&<small>{selected}</small>}</span>
   <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>
   <select aria-label={label+" 필터"} value={value} onChange={e=>onChange(e.target.value)}>{options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select>
 </div>;
}
