"use client";

import { TECH_CRUMB } from "../settings/ops-settings";
import { Select } from "../ui/select";
import { useAdminApi } from "../api/context";
import Link, { useAdminRouter } from "../ui/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { PAGE_SIZE_DEFAULT } from "../api/endpoints";
import { CASE_SEVERITIES, CASE_STATUSES, type ReviewCaseRow } from "../api/types";
import { formatDateTime, reasonError, UUID_RE } from "../model/format";
import { CASE_SEVERITY, CASE_STATUS, CASE_TYPE, PAYMENT_STATUS, labelOf } from "../model/labels";
import { useAdminSession } from "../shell/session";
import { useAsync, useMutation } from "../ui/hooks";
import { Callout, ConfirmDialog, EmptyState, ErrorState, IdText, LoadingBlock, LoadingRows, PageHeader, Pagination, ReasonField, StatusBadge, useToast } from "../ui/primitives";
import { oneOf, parseOffset, useQueryState } from "../ui/query-state";

export function ReviewCasesList() {
  const api = useAdminApi();
  const router = useAdminRouter();
  const q = useQueryState();
  const raw = q.get("status");
  // 기본은 미처리. "ALL"은 전체.
  const status = raw === "ALL" ? null : (oneOf(raw, CASE_STATUSES) ?? "OPEN");
  const severity = oneOf(q.get("severity"), CASE_SEVERITIES);
  const orderId = UUID_RE.test(q.get("orderId")) ? q.get("orderId") : null;
  const offset = parseOffset(q.get("offset"));
  const list = useAsync(() => api.reviewCases({ status, severity, orderId, offset, limit: PAGE_SIZE_DEFAULT }), [status, severity, orderId, offset]);

  return (
    <>
      <PageHeader crumbs={[TECH_CRUMB]} title="확인 필요 사안 전체(기술 진단)" description="예매에 연결된 사안은 예매 상세에서 확인·처리합니다. 이 화면은 예매에 묶이지 않은 사안과 전체 점검용입니다." />
      <div className="adm-filters">
        <div className="adm-filter">
          <span>상태</span>
          <div className="adm-chips">
            {CASE_STATUSES.map((s) => (
              <button key={s} type="button" className="adm-chip" aria-pressed={status === s} onClick={() => q.set({ status: s === "OPEN" ? null : s })}>
                {labelOf(CASE_STATUS, s).label}
              </button>
            ))}
            <button type="button" className="adm-chip" aria-pressed={status === null} onClick={() => q.set({ status: "ALL" })}>
              전체
            </button>
          </div>
        </div>
        <label className="adm-filter">
          <span>중요도</span>
          <Select className="adm-select" value={severity ?? ""} onChange={(e) => q.set({ severity: e.target.value || null })}>
            <option value="">전체</option>
            {CASE_SEVERITIES.map((s) => (
              <option key={s} value={s}>
                {labelOf(CASE_SEVERITY, s).label}
              </option>
            ))}
          </Select>
        </label>
        {orderId && (
          <button type="button" className="adm-btn adm-btn-ghost" onClick={() => q.set({ orderId: null })}>
            주문 {orderId.slice(0, 8)} 필터 해제
          </button>
        )}
      </div>
      {list.status === "error" ? (
        <div className="adm-table-wrap">
          <ErrorState error={list.error} onRetry={list.reload} />
        </div>
      ) : !list.data ? (
        <LoadingRows cols={6} />
      ) : list.data.items.length === 0 ? (
        <div className="adm-table-wrap">
          <EmptyState title={status === "OPEN" ? "미처리 사안이 없습니다" : "조건에 맞는 사안이 없습니다"} />
        </div>
      ) : (
        <>
          <div className="adm-table-wrap" aria-busy={list.status === "loading"}>
            <table className="adm-table">
              <thead>
                <tr>
                  <th>유형</th>
                  <th>중요도</th>
                  <th>상태</th>
                  <th>주문</th>
                  <th>결제</th>
                  <th>환불</th>
                  <th>발생</th>
                  <th>종료</th>
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((c) => (
                  <tr key={c.id} className="adm-row-link" onClick={() => router.push(`/admin/review-cases/${c.id}`)}>
                    <td>
                      <Link className="adm-link" href={`/admin/review-cases/${c.id}`} onClick={(e) => e.stopPropagation()}>
                        {CASE_TYPE[c.caseType] ?? c.caseType}
                      </Link>
                    </td>
                    <td>
                      <StatusBadge map={CASE_SEVERITY} value={c.severity} />
                    </td>
                    <td>
                      <StatusBadge map={CASE_STATUS} value={c.status} />
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <IdText id={c.orderId} href={c.orderId ? `/admin/orders/${c.orderId}` : undefined} />
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <IdText id={c.paymentId} href={c.paymentId ? `/admin/payments/${c.paymentId}` : undefined} />
                    </td>
                    <td>
                      <IdText id={c.refundId} />
                    </td>
                    <td className="time">{formatDateTime(c.createdAt)}</td>
                    <td className="time">{formatDateTime(c.resolvedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination offset={offset} limit={list.data.limit} count={list.data.items.length} hasMore={list.data.hasMore} onChange={(o) => q.set({ offset: o || null }, false)} />
        </>
      )}
    </>
  );
}

/** 서버 재조회 응답({kind, results})을 운영자 문장으로 바꾼다. 형태를 모르면 단정하지 않는다. */
export function describeRequery(r: Record<string, unknown>): { tone: "green" | "amber" | "red"; text: string } {
  const kind = r.kind;
  const res = (r.results && typeof r.results === "object" ? r.results : {}) as Record<string, unknown>;
  const n = (k: string) => (typeof res[k] === "number" ? (res[k] as number) : 0);
  if (kind === "PROVIDER_UNAVAILABLE") return { tone: "red", text: "결제사 조회 기능이 연결되지 않아 결제 상태를 확인하지 못했습니다." };
  if (kind === "NOT_DUE_OR_INELIGIBLE") return { tone: "amber", text: "지금은 다시 확인할 대상이 아니거나 다른 처리가 진행 중입니다. 잠시 뒤 다시 확인하세요." };
  if (kind === "CHECKED") {
    if (n("approved") > 0) return { tone: "green", text: "결제사에서 결제 완료를 확인했습니다. 주문이 결제 완료로 처리되었는지 확인하세요." };
    if (n("failed") > 0) return { tone: "amber", text: "결제사에서 결제 실패를 확인했습니다. 좌석 점유는 해제됩니다." };
    if (n("rescheduled") > 0) return { tone: "amber", text: "결제 결과가 아직 확정되지 않아 다음 자동 확인으로 미뤘습니다." };
    return { tone: "amber", text: "결제 상태를 확인했지만 결과를 확정하지 못했습니다." };
  }
  return { tone: "amber", text: "결제 상태 확인 요청이 처리되었습니다. 결과는 결제 상태에서 확인하세요." };
}

/** 서버가 실제로 처리하는 작업만 노출한다: ACKNOWLEDGE(정보성 사안), REQUERY(결과 미확인 결제가 연결된 사안). */
export function availableCaseActions(c: ReviewCaseRow, paymentStatus: string | null): ("ACKNOWLEDGE" | "REQUERY")[] {
  if (c.status === "RESOLVED") return [];
  const out: ("ACKNOWLEDGE" | "REQUERY")[] = [];
  if (c.severity === "INFO") out.push("ACKNOWLEDGE");
  if (c.paymentId && paymentStatus === "UNKNOWN") out.push("REQUERY");
  return out;
}

export function ReviewCaseDetail() {
  const api = useAdminApi();
  const { id } = useParams<{ id: string }>();
  const { can } = useAdminSession();
  const toast = useToast();
  const d = useAsync(() => api.reviewCase(id), [id]);
  const c = d.data;
  const payment = useAsync(() => (c?.paymentId ? api.payment(c.paymentId) : Promise.resolve(null)), [c?.paymentId, c?.status]);
  const [action, setAction] = useState<"ACKNOWLEDGE" | "REQUERY" | null>(null);
  const [result, setResult] = useState<Record<string, unknown> | null>(null);

  if (d.status === "error" && !c) return <ErrorState error={d.error} onRetry={d.reload} title="사안을 불러오지 못했습니다" />;
  if (!c) return <LoadingBlock />;
  const actions = availableCaseActions(c, payment.data?.status ?? null).filter((a) => (a === "ACKNOWLEDGE" ? can("REVIEW_GENERAL") : can("PAYMENT_REQUERY")));

  return (
    <>
      <PageHeader
        crumbs={[TECH_CRUMB, { href: "/admin/review-cases", label: "확인 필요 사안 전체" }]}
        title={
          <span style={{ display: "inline-flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            {CASE_TYPE[c.caseType] ?? c.caseType}
            <StatusBadge map={CASE_SEVERITY} value={c.severity} />
            <StatusBadge map={CASE_STATUS} value={c.status} />
          </span>
        }
        description={`발생 ${formatDateTime(c.createdAt, true)}`}
        actions={
          <>
            <button type="button" className="adm-btn" onClick={d.reload}>
              새로고침
            </button>
            {actions.map((a) => (
              <button key={a} type="button" className="adm-btn adm-btn-primary" onClick={() => setAction(a)}>
                {a === "ACKNOWLEDGE" ? "확인 완료" : "결제 상태 다시 확인"}
              </button>
            ))}
          </>
        }
      />
      <Callout tone="blue">
        사안 상세 내용(원문 detail·처리 메모)은 개인정보 노출 방지 정책 확정 전까지 서버가 제공하지 않습니다. 연결된 주문·결제 화면에서 상황을 확인하세요. 증빙 기반 결제 확정·좌석 해제·초과 결제 반환 생성 등 다른 처리는 아직 서버에서 지원하지 않습니다.
      </Callout>
      {result && (() => {
        const r = describeRequery(result);
        return (
          <Callout tone={r.tone} title="결제 상태 확인 결과">
            {r.text} 아래 결제 상태와 연결된 주문을 다시 확인하세요.
          </Callout>
        );
      })()}
      <section className="adm-panel">
        <div className="adm-panel-head">
          <h2>연결 정보</h2>
        </div>
        <div className="adm-panel-body">
          <dl className="adm-dl">
            <dt>주문</dt>
            <dd>
              <IdText id={c.orderId} href={c.orderId ? `/admin/orders/${c.orderId}` : undefined} />
            </dd>
            <dt>결제</dt>
            <dd>
              <IdText id={c.paymentId} href={c.paymentId ? `/admin/payments/${c.paymentId}` : undefined} />
              {payment.data && (
                <>
                  {" "}
                  · 현재 결제 상태 <StatusBadge map={PAYMENT_STATUS} value={payment.data.status} />
                </>
              )}
            </dd>
            <dt>환불</dt>
            <dd>
              <IdText id={c.refundId} href={c.refundId && c.orderId ? `/admin/orders/${c.orderId}?refund=${c.refundId}` : undefined} />
            </dd>
            <dt>담당자</dt>
            <dd>
              <IdText id={c.assignedAdminId} />
            </dd>
            <dt>처리 방식</dt>
            <dd>{c.resolutionAction ?? "—"}</dd>
            <dt>종료</dt>
            <dd>{formatDateTime(c.resolvedAt, true)}</dd>
            <dt>사안 ID</dt>
            <dd className="mono">{c.id}</dd>
          </dl>
        </div>
      </section>
      {action && (
        <CaseActionDialog
          caseId={c.id}
          action={action}
          onClose={() => setAction(null)}
          onDone={(r) => {
            setAction(null);
            if (action === "REQUERY") setResult(r);
            toast(action === "ACKNOWLEDGE" ? "사안을 확인 완료했습니다." : "결제 상태를 다시 확인했습니다.");
            d.reload();
            payment.reload();
          }}
        />
      )}
    </>
  );
}

export function CaseActionDialog({ caseId, action, onClose, onDone }: { caseId: string; action: "ACKNOWLEDGE" | "REQUERY"; onClose: () => void; onDone: (r: Record<string, unknown>) => void }) {
  const api = useAdminApi();
  const [note, setNote] = useState("");
  const [touched, setTouched] = useState(false);
  const err = reasonError(note);
  const m = useMutation(() => api.reviewAction(caseId, action, note.trim()));
  return (
    <ConfirmDialog
      title={action === "ACKNOWLEDGE" ? "사안 확인 완료" : "결제 상태 다시 확인"}
      description={
        action === "ACKNOWLEDGE"
          ? "조치 없이 사안을 종료합니다. 사유가 감사 로그에 남습니다."
          : "이 사안의 결제 상태를 결제사에 다시 확인합니다(조회만 하며 결제나 취소를 실행하지 않습니다). 결과는 서버 규칙대로만 반영되며 수동 확정은 하지 않습니다. 이 환경에서 재조회가 비활성화되어 있으면 거부됩니다."
      }
      confirmLabel={action === "ACKNOWLEDGE" ? "확인 완료" : "상태 확인"}
      busy={m.busy}
      error={m.error}
      onClose={onClose}
      onConfirm={async () => {
        setTouched(true);
        if (err) return;
        const r = await m.run();
        if (r.ok) onDone(r.value);
      }}
    >
      <ReasonField value={note} onChange={setNote} label="처리 메모" error={touched ? err : null} />
    </ConfirmDialog>
  );
}
