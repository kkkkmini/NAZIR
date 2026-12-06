"use client";

import { useParams, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useAdminApi, useOps } from "../api/context";
import { BookingDetailView } from "./booking-detail";
import type { OrderDetail as Order } from "../api/types";
import { formatDateTime, formatWon } from "../model/format";
import { labelOf, HOLD_STATUS, LOG_SOURCE, ORDER_STATUS, PAYMENT_METHOD, PAYMENT_ROLE, PAYMENT_STATUS, REFUND_STATUS, REFUND_TYPE, TICKET_STATUS, textOf } from "../model/labels";
import { excessPayments, primaryPayments } from "../model/refund";
import { RefundRequestDialog } from "../refunds/refund-request-dialog";
import { RefundWorkflow } from "../refunds/refund-workflow";
import { useAdminSession } from "../shell/session";
import { useAsync } from "../ui/hooks";
import Link from "../ui/link";
import { ErrorState, freshLabel, LoadingBlock, PageHeader, StaleNotice, StatusBadge, useToast } from "../ui/primitives";
import { useSessionDirectory } from "../ui/sessions";
import { PiiValue } from "./pii-reveal";
import { safeBack } from "../model/back";
import { useQueryState } from "../ui/query-state";

/** 주문 상태별 '지금 할 일' 안내(서버 상태만 근거로 한다). */
export function orderGuide(o: Order): string | null {
  const inFlight = o.refunds.filter((r) => r.status === "REQUESTED" || r.status === "VERIFYING");
  if (o.refunds.some((r) => r.status === "FAILED")) return "PG가 거절한 환불이 있습니다(실패 확정). 아래 ‘환불’에서 실패 사유를 확인하세요. 같은 좌석에 새 환불을 만들지 마세요.";
  if (inFlight.length > 0) return `환불 ${inFlight.length}건이 진행 중입니다. 아래 ‘환불’에서 다음 단계를 진행하세요. 검증이 끝나기 전에는 고객에게 환불 완료를 안내하지 마세요.`;
  switch (o.status) {
    case "PENDING":
      return `고객이 결제를 진행 중입니다. 좌석은 ${formatDateTime(o.holdExpiresAt, true)}까지 임시 점유되며, 결제가 없으면 자동으로 풀립니다.`;
    case "PAYMENT_CONFIRMING":
      return null; // 정상 진행(3분 보호 중) — 안내 불필요
    case "PAYMENT_UNKNOWN":
      return "결제 결과가 아직 확정되지 않았습니다. 자동 재조회 중이며, 오래가면 ‘확인 필요 사안’이 열립니다. 결과 확인 전에는 재결제나 환불을 안내하지 마세요.";
    case "REVIEW_REQUIRED":
      return "자동 확정이 멈춘 주문입니다(승인 금액 불일치, 점유 만료 뒤 승인 등). 티켓은 발권되지 않았습니다. 연결된 확인 필요 사안에서 원인을 확인하고 처리하세요.";
    case "UNFULFILLED":
      return "발권 불가로 종료된 주문입니다. 좌석은 해제됐고 티켓은 없습니다. 승인된 금액의 반환은 아래 환불 내역과 확인 필요 사안에서 추적하세요.";
    case "PAID":
      return null;
    case "CANCELED":
    case "EXPIRED":
      return "결제되지 않은 주문입니다. 좌석은 다시 판매 가능 상태로 돌아갔습니다.";
    case "REFUNDED":
      return null;
    default:
      return "콘솔이 모르는 주문 상태입니다. 결제 내역과 서비스 상태를 확인하고 개발 담당자에게 주문번호를 전달하세요.";
  }
}

export function OrderDetailView() {
  return useOps() ? <BookingDetailView /> : <LiveOrderDetail />;
}

function LiveOrderDetail() {
  const api = useAdminApi();
  const { id } = useParams<{ id: string }>();
  const focusRefund = useSearchParams().get("refund");
  const detail = useAsync(() => api.order(id), [id]);
  const back = safeBack(useQueryState().get("from"));
  const dir = useSessionDirectory();
  const { can } = useAdminSession();
  const toast = useToast();
  const [requesting, setRequesting] = useState(false);

  useEffect(() => {
    if (detail.status === "ready" && focusRefund) document.getElementById(`refund-${focusRefund}`)?.scrollIntoView({ block: "center" });
  }, [detail.status, focusRefund]);

  if (detail.status === "error" && !detail.data) return <ErrorState error={detail.error} onRetry={detail.reload} title="예매를 불러오지 못했습니다" />;
  if (!detail.data) return <LoadingBlock />;
  const o: Order = detail.data;
  const canRequest = can("REFUND_REQUEST") && (primaryPayments(o).length > 0 || excessPayments(o).length > 0);
  const session = dir.byId.get(o.sessionId);
  const primary = o.payments.find((p) => p.role === "PRIMARY" && p.status === "SUCCEEDED") ?? o.payments[0];
  const method = primary ? [textOf(PAYMENT_METHOD, primary.methodType), primary.cardCompany, primary.easyPayProvider].filter((x) => x && x !== "—").join(" · ") : "";
  const guide = orderGuide(o);
  const busy = detail.status === "loading" || detail.stale;

  return (
    <>
      <PageHeader
        crumbs={[{ href: back.href, label: `← ${back.label}` }]}
        title={
          <span style={{ display: "inline-flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <span className="mono" style={{ fontSize: 19 }}>
              {o.orderNumber}
            </span>
            <StatusBadge map={ORDER_STATUS} value={o.status} />
          </span>
        }
        description={`주문 ${formatDateTime(o.createdAt)} · ${detail.status === "loading" ? "다시 조회 중…" : freshLabel(detail.updatedAt)} · 모든 작업은 서버가 상태를 다시 확인한 뒤 처리합니다.`}
        actions={
          <>
            <button type="button" className="adm-btn" onClick={detail.reload} disabled={detail.status === "loading"}>
              {detail.status === "loading" ? "새로고침 중…" : "새로고침"}
            </button>
            {canRequest && (
              <button type="button" className="adm-btn adm-btn-primary" onClick={() => setRequesting(true)} disabled={busy}>
                환불 요청
              </button>
            )}
          </>
        }
      />
      <StaleNotice state={detail} onRetry={detail.reload} what="주문 정보" />
      {guide && <p className="adm-next">{guide}</p>}

      <dl className="adm-summary">
        <div>
          <dt>회차</dt>
          <dd>
            {session ? `${session.index}회 · ${session.short}` : "—"}
            <small>{session ? session.show.title : "회차 정보 확인 중"}</small>
          </dd>
        </div>
        <div>
          <dt>좌석</dt>
          <dd>
            {o.items.length}석
            <small>{o.items.map((i) => i.seatLabel ?? "—").join(", ")}</small>
          </dd>
        </div>
        <div>
          <dt>결제 금액</dt>
          <dd>
            {formatWon(o.totalAmount)}
            <small>{primary ? `${labelOf(PAYMENT_STATUS, primary.status).label}${method ? ` · ${method}` : ""}` : "결제 시도 없음"}</small>
          </dd>
        </div>
        <div>
          <dt>예매자</dt>
          <dd>
            {o.customerName ?? "—"}
            <small>{o.customerPhone ? `연락처 끝자리 ${o.customerPhone.slice(-4)}` : "연락처 없음"}</small>
          </dd>
        </div>
      </dl>

      <div className="adm-grid-2">
        <div>
          <section className="adm-panel">
            <div className="adm-panel-head">
              <h2>좌석·티켓</h2>
              <span className="muted">{o.items.length}석</span>
              <span className="adm-spacer" />
              <Link className="adm-link" href={`/admin/seats?session=${o.sessionId}`} style={{ fontSize: 12.5 }}>
                배치도에서 보기
              </Link>
            </div>
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>좌석</th>
                    <th className="num">가격</th>
                    <th>티켓</th>
                    <th>티켓 번호</th>
                    <th>점유</th>
                  </tr>
                </thead>
                <tbody>
                  {o.items.map((i) => {
                    return (
                      <tr key={i.id}>
                        <td style={{ fontWeight: 600 }}>{i.seatLabel ?? "—"}</td>
                        <td className="num">{formatWon(i.price)}</td>
                        <td>{i.ticketStatus ? <StatusBadge map={TICKET_STATUS} value={i.ticketStatus} /> : <span className="muted">미발권</span>}</td>
                        <td className="mono">{i.ticketNumber ?? "—"}</td>
                        <td className="muted">{textOf(HOLD_STATUS, i.holdStatus)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section className="adm-panel">
            <div className="adm-panel-head">
              <h2>환불</h2>
              <span className="muted">{o.refunds.length}건</span>
              <span className="adm-spacer" />
              {canRequest && (
                <button type="button" className="adm-btn adm-btn-sm" onClick={() => setRequesting(true)} disabled={busy}>
                  환불 요청
                </button>
              )}
            </div>
            {o.refunds.length === 0 ? (
              <div className="adm-panel-body muted">환불 요청이 없습니다.</div>
            ) : (
              o.refunds.map((r) => <RefundWorkflow key={r.id} refund={r} onChanged={detail.reload} disabled={busy} />)
            )}
          </section>

          <section className="adm-panel">
            <div className="adm-panel-head">
              <h2>결제</h2>
              <span className="muted">{o.payments.length}건</span>
            </div>
            {o.payments.length === 0 ? (
              <div className="adm-panel-body muted">결제 시도가 없습니다.</div>
            ) : (
              <div className="adm-table-wrap">
                <table className="adm-table">
                  <thead>
                    <tr>
                      <th>상태</th>
                      <th>구분</th>
                      <th>수단</th>
                      <th className="num">승인 금액</th>
                      <th className="num">환불 누적</th>
                      <th>승인 시각</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {o.payments.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <StatusBadge map={PAYMENT_STATUS} value={p.status} />
                        </td>
                        <td>{p.role ? <StatusBadge map={PAYMENT_ROLE} value={p.role} /> : <span className="muted">—</span>}</td>
                        <td>{[textOf(PAYMENT_METHOD, p.methodType), p.cardCompany, p.easyPayProvider].filter((x) => x && x !== "—").join(" · ") || "—"}</td>
                        <td className="num">{formatWon(p.approvedAmount ?? p.requestedAmount)}</td>
                        <td className="num">{p.refundedAmount === "0" ? <span className="muted">0원</span> : formatWon(p.refundedAmount)}</td>
                        <td className="time">{formatDateTime(p.approvedAt)}</td>
                        <td>
                          <Link className="adm-link" href={`/admin/payments/${p.id}`}>
                            결제 상세
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="adm-panel">
            <div className="adm-panel-head">
              <h2>처리 이력</h2>
            </div>
            <div className="adm-panel-body">
              {o.logs.length === 0 ? (
                <span className="muted">기록이 없습니다.</span>
              ) : (
                <ol className="adm-timeline">
                  {[...o.logs].reverse().map((l) => (
                    <li key={l.id}>
                      {l.fromStatus ? `${labelOf(ORDER_STATUS, l.fromStatus).label} → ` : ""}
                      <strong>{labelOf(ORDER_STATUS, l.toStatus).label}</strong>
                      <span className="muted"> · {textOf(LOG_SOURCE, l.source)}</span>
                      <time>{formatDateTime(l.createdAt, true)}</time>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </section>
        </div>

        <aside>
          <section className="adm-panel">
            <div className="adm-panel-head">
              <h2>예매자</h2>
            </div>
            <div className="adm-panel-body">
              <dl className="adm-dl">
                <dt>이름</dt>
                <dd>
                  <PiiValue orderId={o.id} field="customerName" masked={o.customerName} />
                </dd>
                <dt>연락처</dt>
                <dd>
                  <PiiValue orderId={o.id} field="customerPhone" masked={o.customerPhone} />
                </dd>
              </dl>
              <p className="muted" style={{ margin: "12px 0 0", fontSize: 12 }}>
                기본은 가려서 표시합니다. 원문은 최고 관리자가 사유를 남기고 한 항목씩 볼 수 있으며 1분 뒤 다시 가려집니다.
              </p>
            </div>
          </section>
          <section className="adm-panel">
            <div className="adm-panel-head">
              <h2>주문 정보</h2>
            </div>
            <div className="adm-panel-body">
              <dl className="adm-dl">
                <dt>주문 시각</dt>
                <dd>{formatDateTime(o.createdAt, true)}</dd>
                <dt>결제 완료</dt>
                <dd>{formatDateTime(o.paidAt, true)}</dd>
                <dt>점유 만료</dt>
                <dd>{formatDateTime(o.holdExpiresAt, true)}</dd>
                <dt>환불</dt>
                <dd>
                  {o.refunds.length === 0
                    ? "없음"
                    : o.refunds.map((r) => (
                        <div key={r.id}>
                          {REFUND_TYPE[r.refundType]} {formatWon(r.totalAmount)} · {labelOf(REFUND_STATUS, r.status).label}
                        </div>
                      ))}
                </dd>
              </dl>
              <details className="adm-details">
                <summary>기술 정보</summary>
                <dl className="adm-dl">
                  <dt>주문 ID</dt>
                  <dd className="mono">{o.id}</dd>
                  <dt>회차 ID</dt>
                  <dd className="mono">{o.sessionId}</dd>
                  <dt>좌석 키</dt>
                  <dd className="mono">{o.items.map((i) => i.svgSeatId).join(", ")}</dd>
                </dl>
              </details>
            </div>
          </section>
          <section className="adm-panel">
            <div className="adm-panel-head">
              <h2>관련 화면</h2>
            </div>
            <div className="adm-panel-body" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <Link className="adm-link" href={`/admin/review-cases?orderId=${o.id}`}>
                이 주문의 확인 필요 사안 →
              </Link>
              <Link className="adm-link" href={`/admin/payments?orderId=${o.id}`}>
                이 주문의 결제 목록 →
              </Link>
              <Link className="adm-link" href={`/admin/refunds?orderId=${o.id}`}>
                이 주문의 환불 목록 →
              </Link>
              <Link className="adm-link" href={`/admin/orders?sessionId=${o.sessionId}`}>
                같은 회차 주문 →
              </Link>
            </div>
          </section>
        </aside>
      </div>
      {requesting && (
        <RefundRequestDialog
          order={o}
          onClose={() => setRequesting(false)}
          onCreated={() => {
            setRequesting(false);
            toast("환불 요청을 기록했습니다. 다음 단계를 진행하세요.");
            detail.reload();
          }}
        />
      )}
    </>
  );
}
