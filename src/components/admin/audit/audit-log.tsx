"use client";

import { useAdminApi, useOps } from "../api/context";
import { ActivityView, SettingsTabs } from "../settings/ops-settings";
import Link from "../ui/link";
import { useEffect, useRef, useState } from "react";
import { useSettingsDirectory } from "../settings/directory";
import { PAGE_SIZE_DEFAULT } from "../api/endpoints";
import { SearchField, FilterToggle } from "../orders/search-ui";
import { withFrom } from "../model/back";
import { formatDateTime } from "../model/format";
import { AUDIT_ACTION, SALES_STATUS, SEAT_STATUS, labelOf, textOf } from "../model/labels";
import { useAdminSession } from "../shell/session";
import { useAsync } from "../ui/hooks";
import { Callout, EmptyState, ErrorState, LoadingRows, PageHeader, Pagination } from "../ui/primitives";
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
  const [filtersOpen,setFiltersOpen]=useState(false);
  const filterRef=useRef<HTMLDivElement>(null);
  const recordsRef=useRef<HTMLDivElement>(null);
  useEffect(()=>{if(recordsRef.current)recordsRef.current.scrollTop=0;},[offset,adminId,targetId,action,query,days]);
  useEffect(()=>{
    if(!filtersOpen)return;
    const close=(e:PointerEvent)=>{if(!filterRef.current?.contains(e.target as Node))setFiltersOpen(false);};
    document.addEventListener("pointerdown",close);
    return ()=>document.removeEventListener("pointerdown",close);
  },[filtersOpen]);
  const filterCount=Number(!!adminId)+Number(!!action)+Number(!!targetId);
  const actorName=directory.data?.items.find(x=>x.id===adminId)?.name??"선택된 처리자";
  const reset=()=>{qs.set({adminId:null,targetId:null,action:null,offset:null});setFiltersOpen(false);};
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
        <div className="adm-settings-auditToolbar">
          <select className="adm-settings-auditPeriod" value={daysRaw} onChange={e=>qs.set({days:e.target.value||null})} aria-label="기간">
            <option value="">전체 기간</option><option value="1">오늘</option><option value="7">최근 7일</option><option value="30">최근 30일</option><option value="90">최근 90일</option>
          </select>
          <SearchField label="작업 기록 검색" placeholder="기록 검색" value={draft} onChange={v=>setDraft(v.slice(0,60))} onSubmit={submit} onClear={()=>{setDraft("");qs.set({q:null});}}><button type="submit" className="adm-settings-searchSubmit" aria-label="검색 실행">검색</button></SearchField>
          <div className="adm-settings-filterAnchor" ref={filterRef} onKeyDown={e=>{if(e.key==="Escape"&&filtersOpen){e.preventDefault();e.stopPropagation();setFiltersOpen(false);}}}>
            <FilterToggle count={filterCount} open={filtersOpen} onToggle={()=>setFiltersOpen(v=>!v)}/>
            {filtersOpen&&<div className="adm-settings-filterPop" role="dialog" aria-label="작업 기록 필터">
              <div className="adm-settings-filterTitle"><strong>필터</strong><button type="button" onClick={()=>setFiltersOpen(false)} aria-label="필터 닫기">×</button></div>
              <label>처리자<select value={adminId} onChange={e=>qs.set({adminId:e.target.value||null})}><option value="">모든 처리자</option>
                {adminId&&!directory.data?.items.some(x=>x.id===adminId)&&<option value={adminId}>선택된 처리자</option>}
                {directory.data?.items.map(x=><option key={x.id} value={x.id}>{x.name}{x.active?"":" (비활성)"}</option>)}
              </select></label>
              {directory.status==="error"&&<small>처리자 목록을 불러오지 못했습니다.</small>}
              <label>작업<select value={action} onChange={e=>qs.set({action:e.target.value||null})}><option value="">모든 작업</option>{Object.entries(AUDIT_ACTION).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
              <div className="adm-settings-filterFoot"><button type="button" className="adm-btn adm-btn-ghost adm-btn-sm" onClick={reset}>초기화</button><button type="button" className="adm-btn adm-btn-primary adm-btn-sm" onClick={()=>setFiltersOpen(false)}>완료</button></div>
            </div>}
          </div>
          <button type="button" className="adm-settings-auditRefresh" aria-label="작업 기록 새로고침" title="새로고침" onClick={()=>{list.reload();directory.reload();}}><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2 6M20 4v7h-7"/></svg></button>
        </div>
        {filterCount>0&&<div className="adm-settings-filterChips">{adminId&&<button type="button" onClick={()=>qs.set({adminId:null})}>{actorName} ×</button>}{action&&<button type="button" onClick={()=>qs.set({action:null})}>{AUDIT_ACTION[action]??"선택된 작업"} ×</button>}{targetId&&<button type="button" onClick={()=>qs.set({targetId:null})}>대상 ×</button>}</div>}
      </div>
      <div className="adm-settings-auditRecords" ref={recordsRef} tabIndex={0} aria-label="작업 기록 목록">
      {list.status === "error" ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : list.status==="loading"||!list.data ? (
        <LoadingRows cols={4} />
      ) : list.data.items.length === 0 ? (
        <div className="adm-table-wrap">
          <EmptyState title="조건에 맞는 기록이 없습니다" />
        </div>
      ) : (
        <>
          <div className="adm-settings-auditTableWrap">
            <table className="adm-settings-auditTable">
              <thead>
                <tr>
                  <th>시각</th>
                  <th>처리자</th>
                  <th>작업</th>
                  <th>내용</th>
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((r) => (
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
        </>
      )}
      </div>
      {list.status==="success"&&list.data&&<div className="adm-settings-auditFooter"><Pagination offset={offset} limit={PAGE_SIZE_DEFAULT} count={list.data.items.length} hasMore={list.data.hasMore} onChange={o=>qs.set({offset:o?String(o):null},false)}/></div>}
      </div>
    </>
  );
}
