"use client";

import { useParams, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useAdminApi, useOps } from "../api/context";
import { BookingDetailView } from "./booking-detail";
import {ManualOrderWorkspace} from "./manual-order-workspace";
import {manualStatus} from "../model/manual-order-ux";
import {Badge} from "../ui/primitives";
import type { OrderDetail as Order } from "../api/types";
import { formatDateTime, formatWon } from "../model/format";
import { labelOf, HOLD_STATUS, LOG_SOURCE, ORDER_STATUS, REFUND_STATUS, REFUND_TYPE, TICKET_STATUS, textOf } from "../model/labels";
import { excessPayments, primaryPayments } from "../model/refund";
import { RefundRequestDialog } from "../refunds/refund-request-dialog";
import { RefundWorkflow } from "../refunds/refund-workflow";
import { useAdminSession } from "../shell/session";
import { useAsync } from "../ui/hooks";
import { HoldCountdown } from "../ui/hold-countdown";
import Link from "../ui/link";
import { ErrorState, freshLabel, LoadingBlock, PageHeader, StaleNotice, StatusBadge, useToast } from "../ui/primitives";
import { useSessionDirectory } from "../ui/sessions";
import { PiiValue } from "./pii-reveal";
import { BookingFacts, OrderCases, PaymentLedger, paymentFactRows, paymentFacts } from "./order-inline";
import { safeBack } from "../model/back";
import { useQueryState } from "../ui/query-state";

/** 주문 상태별 '지금 할 일' 안내(서버 상태만 근거로 한다). */
export function orderGuide(o: Order): string | null {
  const inFlight = o.refunds.filter((r) => r.status === "REQUESTED" || r.status === "VERIFYING");
  if (o.refunds.some((r) => r.status === "FAILED")) return "결제사가 거절한 환불이 있습니다(실패 확정). 아래 ‘환불’에서 실패 사유를 확인하세요. 같은 좌석에 새 환불을 만들지 마세요.";
  if (inFlight.length > 0) return `환불 ${inFlight.length}건이 진행 중입니다. 아래 ‘환불’에서 다음 단계를 진행하세요. 검증이 끝나기 전에는 고객에게 환불 완료를 안내하지 마세요.`;
  switch (o.status) {
    case "PENDING":
      if(o.holdExpiresAt&&o.serverNow&&Date.parse(o.holdExpiresAt)<=Date.parse(o.serverNow))return "좌석 점유 시간이 종료되었습니다. 서버가 만료 상태를 정리하는 중입니다.";
      return `고객이 결제를 진행 중입니다. 좌석은 ${formatDateTime(o.holdExpiresAt, true)}까지 임시 점유되며, 결제가 없으면 자동으로 풀립니다.`;
    case "PAYMENT_CONFIRMING":
      return null; // 정상 진행(3분 보호 중) — 안내 불필요
    case "PAYMENT_UNKNOWN":
      return "결제 결과가 아직 확정되지 않았습니다. 시스템이 자동으로 다시 확인 중이며, 오래가면 ‘확인 필요 사안’이 열립니다. 결과 확인 전에는 재결제나 환불을 안내하지 마세요.";
    case "REVIEW_REQUIRED":
      return "자동 확정이 멈춘 주문입니다(결제 금액 불일치, 점유 만료 뒤 승인 등). 티켓은 발권되지 않았습니다. 연결된 확인 필요 사안에서 원인을 확인하고 처리하세요.";
    case "UNFULFILLED":
      return "발권 불가로 종료된 주문입니다. 좌석은 해제됐고 티켓은 없습니다. 결제된 금액의 환불은 아래 환불 내역과 확인 필요 사안에서 추적하세요.";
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

export function OrderDetailView({manualTransfer=false}:{manualTransfer?:boolean}={}) {
  return useOps() ? <BookingDetailView /> : <LiveOrderDetail manualTransfer={manualTransfer}/>;
}

function LiveOrderDetail({manualTransfer}:{manualTransfer:boolean}) {
  const api = useAdminApi();
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const focusRefund = params.get("refund");
  const detail = useAsync(() => api.order(id), [id]);
  const back = safeBack(useQueryState().get("from"));
  const dir = useSessionDirectory();
  const { can } = useAdminSession();
  const toast = useToast();
  const [requesting, setRequesting] = useState(false);
  const pending=detail.data?.status==="PENDING"||detail.data?.status==="PAYMENT_CONFIRMING"||detail.data?.status==="PAYMENT_UNKNOWN";
  useEffect(()=>{if(!pending)return;const timer=window.setInterval(()=>{if(document.visibilityState==="visible")detail.reload();},5000);return ()=>window.clearInterval(timer);},[pending,detail.reload]);

  useEffect(() => {
    if (detail.status === "ready" && focusRefund) document.getElementById(`refund-${focusRefund}`)?.scrollIntoView({ block: "center" });
  }, [detail.status, focusRefund]);

  if (detail.status === "error" && !detail.data) return <ErrorState error={detail.error} onRetry={detail.reload} title="예매를 불러오지 못했습니다" />;
  if (!detail.data) return <LoadingBlock />;
  const o: Order = detail.data;
  const canRequest = !manualTransfer && can("REFUND_REQUEST") && (primaryPayments(o).length > 0 || excessPayments(o).length > 0);
  const session = dir.byId.get(o.sessionId);
  const guide = manualTransfer?null:orderGuide(o);
  const busy = detail.status === "loading" || detail.stale;

  return (
    <>
      <PageHeader
        crumbs={[{ href: back.href, label: `← ${back.label}` }]}
        title={
          <span style={{ display: "inline-flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <span className="adm-order-number">
              {o.orderNumber}
            </span>
            {manualTransfer&&o.paymentMode==="MANUAL_TRANSFER"?<Badge tone={manualStatus(o).tone}>{manualStatus(o).label}</Badge>:<StatusBadge map={ORDER_STATUS} value={o.status} />}
          </span>
        }
        description={`예매 ${formatDateTime(o.createdAt)} · ${detail.status === "loading" ? "다시 조회 중…" : freshLabel(detail.updatedAt)}`}
        actions={
          <>
            <button type="button" className="adm-order-refresh" onClick={detail.reload} disabled={detail.status === "loading"}>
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
      {!manualTransfer&&o.status==="PENDING"&&o.holdExpiresAt&&o.serverNow&&<p className="adm-next">남은 좌석 확보 시간: <HoldCountdown key={`${o.id}:${o.holdExpiresAt}`} expiresAt={o.holdExpiresAt} serverNow={o.serverNow} onExpired={detail.reload}/></p>}

      {manualTransfer&&o.paymentMode==="MANUAL_TRANSFER"?<ManualOrderWorkspace key={o.id} order={o} sessionLabel={session?`${session.index}회 · ${session.short}`:"회차 정보 확인 중"} showTitle={session?.show.title??"공연"} from={back.href} focusRefund={focusRefund} openReceipt={params.get("receipt")==="exception"} onChanged={detail.reload} refreshKey={detail.updatedAt}/>:<>
      <BookingFacts
        booking={[
          { label: "예매자", value: o.customerName ?? "—", note: o.customerPhone ? (o.contactUnmasked?o.customerPhone:`연락처 끝자리 ${o.customerPhone.slice(-4)}`) : "연락처 없음" },
          { label: "공연 회차", value: session ? `${session.index}회 · ${session.short}` : "—", note: session ? session.show.title : "회차 정보 확인 중" },
          { label: "유효 티켓", value: `${o.items.filter((i) => i.ticketStatus === "ISSUED" || i.ticketStatus === "USED").length} / ${o.items.length}매`, note: o.items.map((i) => i.seatLabel ?? "—").join(", ") },
        ]}
        payment={paymentFactRows(paymentFacts(o.totalAmount, o.payments, o.refunds))}
      />

      {!manualTransfer&&<OrderCases
        orderId={o.id}
        payments={o.payments}
        ticketSummary={`발권 ${o.items.filter((i) => i.ticketStatus === "ISSUED" || i.ticketStatus === "USED").length}/${o.items.length}매`}
        onChanged={detail.reload}
      />}

      <div className="adm-grid-2">
        <div>
          <section className="adm-panel">
            <div className="adm-panel-head">
              <h2>좌석·티켓</h2>
              <span className="muted">{o.items.length}석</span>
              <span className="adm-spacer" />
              <Link className="adm-link" href={`/admin/seats?session=${o.sessionId}&order=${o.id}`} style={{ fontSize: 12.5 }}>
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

          {<section className="adm-panel">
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
          </section>}

          <section className="adm-panel" id="payments">
            <div className="adm-panel-head">
              <h2>결제</h2>
              <span className="muted">{o.payments.length}건</span>
            </div>
            {manualTransfer?<div className="adm-panel-body">{o.payments.length?o.payments.map(p=><p key={p.id}>계좌이체 기록 · {p.status}</p>):"확정된 입금 기록이 없습니다."}</div>:<PaymentLedger payments={o.payments} refreshKey={detail.updatedAt} />}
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
                  {o.contactUnmasked?(o.customerName??"—"):<PiiValue orderId={o.id} field="customerName" masked={o.customerName} />}
                </dd>
                <dt>연락처</dt>
                <dd>
                  {o.contactUnmasked?(o.customerPhone??"—"):<PiiValue orderId={o.id} field="customerPhone" masked={o.customerPhone} />}
                </dd>
              </dl>
              {!o.contactUnmasked&&<p className="muted" style={{ margin: "12px 0 0", fontSize: 12 }}>기본은 가려서 표시합니다. 원문은 최고 관리자가 사유를 남기고 한 항목씩 볼 수 있으며 1분 뒤 다시 가려집니다.</p>}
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
            </div>
          </section>
          <section className="adm-panel">
            <div className="adm-panel-head">
              <h2>같은 회차</h2>
            </div>
            <div className="adm-panel-body" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <Link className="adm-link" href={`/admin/orders?sessionId=${o.sessionId}`}>
                같은 회차 예매 →
              </Link>
            </div>
          </section>
        </aside>
      </div></>}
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
