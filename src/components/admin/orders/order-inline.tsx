"use client";

import { Fragment, useState } from "react";
import { useAdminApi } from "../api/context";
import type { PaymentRow, ReviewCaseRow } from "../api/types";
import { formatDateTime, formatWon } from "../model/format";
import { CASE_SEVERITY, CASE_STATUS, CASE_TYPE, LOG_SOURCE, PAYMENT_METHOD, PAYMENT_ROLE, PAYMENT_STATUS, labelOf, textOf } from "../model/labels";
import { CaseActionDialog, availableCaseActions, describeRequery } from "../review/review-cases";
import { useAdminSession } from "../shell/session";
import { useAsync } from "../ui/hooks";
import { Callout, ErrorState, LoadingBlock, StatusBadge, useToast } from "../ui/primitives";

/**
 * 예매 상세 안에서 결제·확인 필요 사안을 바로 확인·처리한다(A-2 페이지 계층 정리).
 * 전역 결제/사안 목록으로 이동하지 않는다. 이 주문(orderId)에 속한 데이터만 조회한다.
 */

type PayLike = Pick<PaymentRow, "id" | "status" | "role" | "methodType" | "requestedAmount" | "approvedAmount" | "approvedAt" | "createdAt"> & Partial<Pick<PaymentRow, "refundedAmount" | "lastVerifiedAt" | "cardCompany" | "easyPayProvider" | "provider">>;

export function paymentCause(status: string): string | null {
  if (status === "FAILED") return "PG가 결제를 승인하지 않았습니다(고객 카드 거절·한도·취소 등). 고객은 다시 결제할 수 있습니다.";
  if (status === "UNKNOWN") return "PG 응답을 받지 못해 승인 여부가 확정되지 않았습니다. 서버가 자동으로 다시 조회합니다.";
  if (status === "CONFIRMING") return "PG 승인 결과를 서버가 확인하는 중입니다.";
  if (status === "READY") return "결제창이 열렸고 고객이 아직 결제를 마치지 않았습니다.";
  return null;
}

function PaymentExtra({ id }: { id: string }) {
  const api = useAdminApi();
  const d = useAsync(() => api.payment(id), [id]);
  if (d.status === "error" && !d.data) return <ErrorState error={d.error} onRetry={d.reload} title="결제 이력을 불러오지 못했습니다" />;
  if (!d.data) return <LoadingBlock />;
  const p = d.data;
  return (
    <div className="adm-pay-extra">
      <dl className="adm-dl">
        <dt>요청 금액</dt>
        <dd className="num">{formatWon(p.requestedAmount)}</dd>
        <dt>승인 금액</dt>
        <dd className="num">{formatWon(p.approvedAmount)}</dd>
        <dt>환불 누적</dt>
        <dd className="num">{formatWon(p.refundedAmount)}</dd>
        <dt>승인 시각</dt>
        <dd>{formatDateTime(p.approvedAt, true)}</dd>
        <dt>최근 검증</dt>
        <dd>{formatDateTime(p.lastVerifiedAt, true)}</dd>
        {paymentCause(p.status) && (
          <>
            <dt>사유</dt>
            <dd>{paymentCause(p.status)}</dd>
          </>
        )}
      </dl>
      <h3 className="adm-sub">상태 변경 이력</h3>
      {p.logs.length === 0 ? (
        <span className="muted">기록이 없습니다.</span>
      ) : (
        <ol className="adm-timeline">
          {[...p.logs].reverse().map((l) => (
            <li key={l.id}>
              {l.fromStatus ? `${labelOf(PAYMENT_STATUS, l.fromStatus).label} → ` : ""}
              <strong>{labelOf(PAYMENT_STATUS, l.toStatus).label}</strong>
              <span className="muted"> · {textOf(LOG_SOURCE, l.source)}</span>
              <time>{formatDateTime(l.createdAt, true)}</time>
            </li>
          ))}
        </ol>
      )}
      <details className="adm-tech">
        <summary>기술 정보</summary>
        <dl className="adm-dl">
          <dt>결제 ID</dt>
          <dd className="mono">{p.id}</dd>
          <dt>PG</dt>
          <dd>{p.provider}</dd>
          <dt>통화</dt>
          <dd>{p.currency}</dd>
        </dl>
      </details>
    </div>
  );
}

/** 이 예매의 결제 시도 전체. 핵심 정보만 한 줄, 자세히 펼치면 금액 구분·검증 시각·이력·기술 정보. */
export function PaymentLedger({ payments }: { payments: PayLike[] }) {
  const [open, setOpen] = useState<string | null>(null);
  if (payments.length === 0) return <div className="adm-panel-body muted">결제 시도가 없습니다.</div>;
  const multi = payments.length > 1;
  return (
    <div className="adm-table-wrap">
      <table className="adm-table" data-testid="payment-ledger">
        <thead>
          <tr>
            <th>구분</th>
            <th>상태</th>
            <th>수단</th>
            <th className="num">금액</th>
            <th>시각</th>
            <th aria-label="자세히" />
          </tr>
        </thead>
        <tbody>
          {payments.map((p, i) => (
            <Fragment key={p.id}>
              <tr>
                <td>
                  {p.role === "EXCESS" ? <span className="adm-badge" data-tone="red">중복 결제</span> : p.role && p.role !== "PRIMARY" ? <StatusBadge map={PAYMENT_ROLE} value={p.role} /> : "결제"}
                  {multi && <span className="muted"> · {i + 1}차</span>}
                </td>
                <td>
                  <StatusBadge map={PAYMENT_STATUS} value={p.status} />
                </td>
                <td>{[textOf(PAYMENT_METHOD, p.methodType), p.cardCompany, p.easyPayProvider].filter((x) => x && x !== "—").join(" · ") || "—"}</td>
                <td className="num">
                  {p.approvedAmount ? formatWon(p.approvedAmount) : <span className="muted">요청 {formatWon(p.requestedAmount)}</span>}
                  {p.refundedAmount && p.refundedAmount !== "0" && <div className="muted">환불 −{formatWon(p.refundedAmount)}</div>}
                </td>
                <td className="time">{formatDateTime(p.approvedAt ?? p.createdAt)}</td>
                <td>
                  <button type="button" className="adm-btn adm-btn-sm adm-btn-ghost" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)}>
                    {open === p.id ? "접기" : "자세히"}
                  </button>
                </td>
              </tr>
              {open === p.id && (
                <tr className="adm-row-extra">
                  <td colSpan={6}>
                    <PaymentExtra id={p.id} />
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** 사안 유형별: 왜 생겼는지 / 운영자가 할 일. 서버가 지원하지 않는 처리는 할 수 있다고 쓰지 않는다. */
const CASE_GUIDE: Record<string, { why: string; todo: string }> = {
  PAYMENT_UNKNOWN_PROLONGED: { why: "PG 응답을 30분 이상 확정하지 못했습니다.", todo: "PG 재조회를 요청하세요. 결과가 확정되기 전에는 재결제·환불을 안내하지 마세요." },
  EXCESS_PAYMENT: { why: "같은 예매에 결제가 한 번 더 승인됐습니다.", todo: "추가로 승인된 금액을 고객에게 반환하세요(아래 결제·환불에서 중복 결제 반환)." },
  AMOUNT_MISMATCH: { why: "승인 금액이 주문 금액과 다릅니다.", todo: "결제 내역의 요청·승인 금액을 대조하세요. 증빙 기반 확정·조정은 서버 기능 추가 후 가능합니다(F 요청)." },
  DISALLOWED_METHOD: { why: "허용하지 않은 결제 수단으로 승인됐습니다.", todo: "결제 수단을 확인하고 환불 여부를 결정하세요. 확정 처리는 서버 기능 추가 후 가능합니다(F 요청)." },
  UNFULFILLABLE_APPROVAL: { why: "좌석 점유가 끝난 뒤 결제가 승인되어 발권하지 못했습니다.", todo: "승인된 금액을 환불하세요. 같은 좌석이 남아 있어도 자동 발권되지 않습니다." },
  REFUND_VERIFICATION_PENDING: { why: "PG 취소를 실행했지만 결과가 확정되지 않았습니다.", todo: "환불 결과 확인을 실행하세요. 환불을 다시 실행하지 마세요." },
  REFUND_UNRECORDED: { why: "PG에는 취소가 있는데 콘솔 기록이 없습니다.", todo: "PG 관리자 화면과 대조해 기록하세요(서버 기능 추가 후, F 요청)." },
  REFUND_MISMATCH: { why: "PG 환불 금액과 기록이 다릅니다.", todo: "환불 내역의 금액을 PG와 대조하세요." },
  WEBHOOK_UNMATCHED: { why: "PG 알림이 이 예매와 맞지 않았습니다.", todo: "결제 상태가 정상인지 확인하세요. 정상이면 확인 후 종료합니다." },
  WEBHOOK_FAILED: { why: "PG 알림 처리에 실패했습니다.", todo: "결제 상태를 확인하세요. 서버가 다시 처리합니다." },
  QUOTA_MISMATCH: { why: "구매 한도 계산이 맞지 않습니다.", todo: "좌석·티켓 수를 확인하세요." },
  SEAT_OWNERSHIP_MISMATCH: { why: "좌석 소유 기록이 예매와 다릅니다.", todo: "좌석 관리에서 해당 좌석 상태를 확인하세요." },
  OUTBOX_DEAD: { why: "외부 연동(명단 등) 전송이 반복 실패했습니다.", todo: "설정 › Google Sheets 연동에서 상태를 확인하세요." },
  APPROVAL_EVIDENCE_INCOMPLETE: { why: "승인 증빙이 불완전합니다.", todo: "PG 관리자 화면에서 승인을 확인하세요. 확정 처리는 서버 기능 추가 후 가능합니다(F 요청)." },
  MERCHANT_ID_MISMATCH: { why: "다른 가맹점 ID로 승인됐습니다.", todo: "PG 설정을 확인하세요. 확정 처리는 서버 기능 추가 후 가능합니다(F 요청)." },
};

export function caseGuide(caseType: string) {
  return CASE_GUIDE[caseType] ?? { why: "서버가 자동 처리하지 못한 예외입니다.", todo: "결제·티켓 상태를 확인하세요." };
}

/** 이 예매의 확인 필요 사안 전부를 상세 안에서 보여 주고, 서버가 지원하는 처리만 바로 실행한다. */
export function OrderCases({ orderId, payments, ticketSummary, onChanged }: { orderId: string; payments: PayLike[]; ticketSummary: string; onChanged: () => void }) {
  const api = useAdminApi();
  const { can } = useAdminSession();
  const toast = useToast();
  const cases = useAsync(() => api.reviewCases({ orderId, limit: 100 }), [orderId]);
  const [act, setAct] = useState<{ c: ReviewCaseRow; action: "ACKNOWLEDGE" | "REQUERY" } | null>(null);
  const [results, setResults] = useState<Record<string, Record<string, unknown>>>({});
  const [showResolved, setShowResolved] = useState(false);

  if (cases.status === "error" && !cases.data) return <ErrorState error={cases.error} onRetry={cases.reload} title="확인 필요 사안을 불러오지 못했습니다" />;
  if (!cases.data) return null;
  const rows = cases.data.items.filter((c) => c.orderId === orderId);
  if (rows.length === 0) return null;
  const open = rows.filter((c) => c.status !== "RESOLVED");
  const resolved = rows.filter((c) => c.status === "RESOLVED");
  const shown = showResolved ? rows : open;
  const payOf = (id: string | null) => (id ? payments.find((p) => p.id === id) : undefined);

  return (
    <section className="adm-panel" id="cases" aria-label="확인 필요 사안">
      <div className="adm-panel-head">
        <h2>확인 필요 사안 {open.length > 0 && <span className="adm-count">{open.length}</span>}</h2>
        {resolved.length > 0 && (
          <button type="button" className="adm-btn adm-btn-sm adm-btn-ghost" onClick={() => setShowResolved(!showResolved)}>
            {showResolved ? "진행 중만" : `종료된 사안 ${resolved.length}건 포함`}
          </button>
        )}
      </div>
      <div className="adm-panel-body adm-cases">
        {shown.length === 0 && <span className="muted">진행 중인 사안이 없습니다.</span>}
        {shown.map((c) => {
          const p = payOf(c.paymentId);
          const g = caseGuide(c.caseType);
          const acts = availableCaseActions(c, p?.status ?? null).filter((a) => (a === "ACKNOWLEDGE" ? can("REVIEW_GENERAL") : can("PAYMENT_REQUERY")));
          const res = results[c.id] ? describeRequery(results[c.id]) : null;
          return (
            <article key={c.id} className="adm-case" data-status={c.status}>
              <header>
                <b>{CASE_TYPE[c.caseType] ?? c.caseType}</b>
                <StatusBadge map={CASE_SEVERITY} value={c.severity} />
                <StatusBadge map={CASE_STATUS} value={c.status} />
                <time className="muted">{formatDateTime(c.createdAt)}</time>
              </header>
              <dl className="adm-dl">
                <dt>무슨 일</dt>
                <dd>{CASE_TYPE[c.caseType] ?? c.caseType}</dd>
                <dt>원인</dt>
                <dd>{g.why}</dd>
                <dt>현재 상태</dt>
                <dd>
                  결제 {p ? <StatusBadge map={PAYMENT_STATUS} value={p.status} /> : "—"} · 티켓 {ticketSummary}
                </dd>
                <dt>할 일</dt>
                <dd>{c.status === "RESOLVED" ? `종료됨(${c.resolutionAction ?? "처리"} · ${formatDateTime(c.resolvedAt)})` : g.todo}</dd>
                <dt>결과 확인</dt>
                <dd>처리 후 이 화면의 결제·티켓 상태와 처리 이력에 반영됩니다.</dd>
              </dl>
              {res && (
                <Callout tone={res.tone} title="재조회 결과">
                  {res.text}
                </Callout>
              )}
              {acts.length > 0 && (
                <div className="adm-case-actions">
                  {acts.map((a) => (
                    <button key={a} type="button" className="adm-btn adm-btn-sm adm-btn-primary" onClick={() => setAct({ c, action: a })}>
                      {a === "ACKNOWLEDGE" ? "확인 후 종료" : "PG 결제 재조회"}
                    </button>
                  ))}
                </div>
              )}
            </article>
          );
        })}
      </div>
      {act && (
        <CaseActionDialog
          caseId={act.c.id}
          action={act.action}
          onClose={() => setAct(null)}
          onDone={(r) => {
            const a = act;
            setAct(null);
            if (a.action === "REQUERY") setResults((m) => ({ ...m, [a.c.id]: r }));
            toast(a.action === "ACKNOWLEDGE" ? "사안을 확인 종료했습니다." : "PG 재조회를 실행했습니다.");
            cases.reload();
            onChanged();
          }}
        />
      )}
    </section>
  );
}
