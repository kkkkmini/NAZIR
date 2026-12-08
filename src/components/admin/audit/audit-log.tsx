"use client";

import { Select } from "../ui/select";
import { useAdminApi, useOps } from "../api/context";
import { ActivityView, SettingsTabs } from "../settings/ops-settings";
import Link from "../ui/link";
import { useState, type FormEvent } from "react";
import { PAGE_SIZE_DEFAULT } from "../api/endpoints";
import { formatDateTime } from "../model/format";
import { AUDIT_ACTION, textOf } from "../model/labels";
import { useAdminSession } from "../shell/session";
import { useAsync } from "../ui/hooks";
import { Callout, EmptyState, ErrorState, IdText, LoadingRows, PageHeader, Pagination } from "../ui/primitives";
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
export function AuditLogView() {
  return useOps() ? <ActivityView /> : <LiveAuditLogView />;
}

function LiveAuditLogView() {
  const api = useAdminApi();
  const { can } = useAdminSession();
  const qs = useQueryState();
  const offset = parseOffset(qs.get("offset"));
  const adminId = qs.get("adminId");
  const targetId = qs.get("targetId");
  const action = qs.get("action");
  const query=qs.get("q");
  const allowed = can("AUDIT_READ");
  const list = useAsync(
    () => (allowed ? api.auditLogs({ limit: PAGE_SIZE_DEFAULT, offset, adminId, targetId, action,q:query }) : Promise.resolve(null)),
    [allowed, offset, adminId, targetId, action,query],
  );

  const [draft,setDraft]=useState(query??adminId??targetId??"");
  function submit(e:FormEvent){e.preventDefault();qs.set({q:draft.trim()||null,adminId:null,targetId:null,offset:null});}

  if (!allowed) {
    return (
      <>
        <PageHeader title="작업 기록" />
        <SettingsTabs />
        <Callout tone="amber" title="최고 관리자만 볼 수 있습니다.">
          감사 로그 조회 권한(AUDIT_READ)은 최고 관리자에게만 있습니다. 필요한 경우 최고 관리자에게 요청하세요.
        </Callout>
      </>
    );
  }

  return (
    <>
      <PageHeader title="작업 기록" description="관리자 작업 기록입니다(최신순). 입금·환불·취소 및 좌석 변경을 확인합니다." />
      <SettingsTabs />
      <form className="adm-searchbar" onSubmit={submit}>
        <input type="search" className="adm-input adm-search-input" placeholder="관리자 이름, 작업 사유, 예매번호, 좌석" aria-label="작업 기록 검색" value={draft} maxLength={60} onChange={e=>setDraft(e.target.value)} />
        <Select className="adm-select" value={action ?? ""} onChange={(e) => qs.set({ action: e.target.value || null,offset:null })} aria-label="작업 유형">
          <option value="">모든 작업</option>
          {Object.entries(AUDIT_ACTION).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
        <button type="submit" className="adm-btn">
          검색
        </button>
        {(adminId || targetId || action || query) && (
          <button
            type="button"
            className="adm-btn adm-btn-ghost"
            onClick={() => {
              setDraft("");
              qs.set({ q:null,adminId: null, targetId: null, action: null,offset:null });
            }}
          >
            필터 초기화
          </button>
        )}
      </form>
      {list.status === "error" ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingRows cols={5} />
      ) : list.data.items.length === 0 ? (
        <div className="adm-table-wrap">
          <EmptyState title="조건에 맞는 기록이 없습니다" />
        </div>
      ) : (
        <>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>시각</th>
                  <th>작업</th>
                  <th>관리자</th>
                  <th>대상 유형</th>
                  <th>대상</th>
                  <th>변경</th><th>사유</th>
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((r) => (
                  <tr key={r.id}>
                    <td className="time">{formatDateTime(r.createdAt, true)}</td>
                    <td>{textOf(AUDIT_ACTION, r.action)}</td>
                    <td>
                      {r.adminId ? <Link className="adm-link" href={`/admin/audit?adminId=${r.adminId}`} title={r.adminId}>{r.adminName ?? r.adminId.slice(0,8)}</Link> : <span className="muted">시스템</span>}
                    </td>
                    <td>{textOf(TARGET_LABEL, r.targetType)}</td>
                    <td>
                      <IdText id={r.targetId} href={targetHref(r.targetType, r.targetId)} />
                    </td>
                    <td>{r.beforeStatus||r.afterStatus?`${r.beforeStatus??"—"} → ${r.afterStatus??"—"}`:"—"}</td><td>{r.reason??"—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination offset={offset} limit={PAGE_SIZE_DEFAULT} count={list.data.items.length} hasMore={list.data.hasMore} onChange={(o) => qs.set({ offset: o ? String(o) : null }, false)} />
        </>
      )}
    </>
  );
}
