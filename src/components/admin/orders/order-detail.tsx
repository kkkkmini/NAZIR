"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { adminApi } from "../api/endpoints";
import type { OrderDetail as Order } from "../api/types";
import { formatDateTime, formatWon, sumAmounts } from "../model/format";
import { labelOf, HOLD_STATUS, LOG_SOURCE, ORDER_STATUS, PAYMENT_METHOD, PAYMENT_ROLE, PAYMENT_STATUS, TICKET_STATUS, textOf } from "../model/labels";
import { excessPayments, primaryPayments } from "../model/refund";
import { RefundRequestDialog } from "../refunds/refund-request-dialog";
import { RefundWorkflow } from "../refunds/refund-workflow";
import { useAdminSession } from "../shell/session";
import { useAsync } from "../ui/hooks";
import { Callout, ErrorState, IdText, LoadingBlock, PageHeader, StatusBadge, useToast } from "../ui/primitives";
import { PiiValue } from "./pii-reveal";

export function OrderDetailView() {
  const { id } = useParams<{ id: string }>();
  const focusRefund = useSearchParams().get("refund");
  const detail = useAsync(() => adminApi().order(id), [id]);
  const { can } = useAdminSession();
  const toast = useToast();
  const [requesting, setRequesting] = useState(false);

  useEffect(() => {
    if (detail.status === "ready" && focusRefund) document.getElementById(`refund-${focusRefund}`)?.scrollIntoView({ block: "center" });
  }, [detail.status, focusRefund]);

  if (detail.status === "error" && !detail.data) return <ErrorState error={detail.error} onRetry={detail.reload} title="주문을 불러오지 못했습니다" />;
  if (!detail.data) return <LoadingBlock />;
  const o: Order = detail.data;
  const canRequest = can("REFUND_REQUEST") && (primaryPayments(o).length > 0 || excessPayments(o).length > 0);
  const itemTotal = sumAmounts(o.items.map((i) => i.price));

  return (
    <>
      <PageHeader
        crumbs={[{ href: "/admin/orders", label: "주문 관리" }]}
        title={
          <span style={{ display: "inline-flex", gap: 10, alignItems: "center" }}>
            <span className="mono" style={{ fontSize: 18 }}>
              {o.orderNumber}
            </span>
            <StatusBadge map={ORDER_STATUS} value={o.status} />
          </span>
        }
        description={`생성 ${formatDateTime(o.createdAt)} · 조회 시점 데이터이며 작업 전 서버가 상태를 다시 확인합니다.`}
        actions={
          <>
            <button type="button" className="adm-btn" onClick={detail.reload} disabled={detail.status === "loading"}>
              {detail.status === "loading" ? "새로고침 중…" : "새로고침"}
            </button>
            {canRequest && (
              <button type="button" className="adm-btn adm-btn-primary" onClick={() => setRequesting(true)}>
                환불 요청
              </button>
            )}
          </>
        }
      />
      {detail.status === "error" && (
        <Callout tone="red" title="최신 정보를 불러오지 못했습니다.">
          아래는 이전에 조회한 내용입니다.
        </Callout>
      )}
      <div className="adm-grid-2">
        <div>
          <section className="adm-panel">
            <div className="adm-panel-head">
              <h2>좌석·티켓</h2>
              <span className="muted">{o.items.length}석</span>
              <span className="adm-spacer" />
              <Link className="adm-link" href={`/admin/seats?session=${o.sessionId}`} style={{ fontSize: 12.5 }}>
                회차 좌석 보기
              </Link>
            </div>
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>좌석</th>
                    <th>좌석 키</th>
                    <th className="num">가격</th>
                    <th>점유</th>
                    <th>티켓</th>
                    <th>티켓 번호</th>
                  </tr>
                </thead>
                <tbody>
                  {o.items.map((i) => (
                    <tr key={i.id}>
                      <td>{i.seatLabel ?? "—"}</td>
                      <td className="mono">{i.svgSeatId}</td>
                      <td className="num">{formatWon(i.price)}</td>
                      <td>{textOf(HOLD_STATUS, i.holdStatus)}</td>
                      <td>{i.ticketStatus ? <StatusBadge map={TICKET_STATUS} value={i.ticketStatus} /> : <span className="muted">미발권</span>}</td>
                      <td className="mono">{i.ticketNumber ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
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
                      <th>결제</th>
                      <th>상태</th>
                      <th>역할</th>
                      <th>수단</th>
                      <th className="num">요청</th>
                      <th className="num">승인</th>
                      <th className="num">환불 누적</th>
                      <th>승인 시각</th>
                    </tr>
                  </thead>
                  <tbody>
                    {o.payments.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <IdText id={p.id} href={`/admin/payments/${p.id}`} />
                        </td>
                        <td>
                          <StatusBadge map={PAYMENT_STATUS} value={p.status} />
                        </td>
                        <td>{p.role ? <StatusBadge map={PAYMENT_ROLE} value={p.role} /> : <span className="muted">—</span>}</td>
                        <td>{[textOf(PAYMENT_METHOD, p.methodType), p.cardCompany, p.easyPayProvider].filter((x) => x && x !== "—").join(" · ") || "—"}</td>
                        <td className="num">{formatWon(p.requestedAmount)}</td>
                        <td className="num">{formatWon(p.approvedAmount)}</td>
                        <td className="num">{formatWon(p.refundedAmount)}</td>
                        <td className="time">{formatDateTime(p.approvedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="adm-panel">
            <div className="adm-panel-head">
              <h2>환불</h2>
              <span className="muted">{o.refunds.length}건</span>
            </div>
            {o.refunds.length === 0 ? (
              <div className="adm-panel-body muted">환불 요청이 없습니다.</div>
            ) : (
              o.refunds.map((r) => <RefundWorkflow key={r.id} refund={r} onChanged={detail.reload} />)
            )}
          </section>

          <section className="adm-panel">
            <div className="adm-panel-head">
              <h2>주문 상태 변경 이력</h2>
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
                      {l.adminId && (
                        <span className="muted">
                          {" "}
                          · 관리자 <IdText id={l.adminId} />
                        </span>
                      )}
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
              <h2>주문 정보</h2>
            </div>
            <div className="adm-panel-body">
              <dl className="adm-dl">
                <dt>주문 금액</dt>
                <dd className="num">{formatWon(o.totalAmount)}</dd>
                <dt>좌석 합계</dt>
                <dd className="num">{itemTotal === null ? "—" : formatWon(itemTotal)}</dd>
                <dt>회차</dt>
                <dd>
                  <IdText id={o.sessionId} href={`/admin/seats?session=${o.sessionId}`} />
                </dd>
                <dt>생성</dt>
                <dd>{formatDateTime(o.createdAt, true)}</dd>
                <dt>점유 만료</dt>
                <dd>{formatDateTime(o.holdExpiresAt, true)}</dd>
                <dt>결제 완료</dt>
                <dd>{formatDateTime(o.paidAt, true)}</dd>
                <dt>주문 ID</dt>
                <dd className="mono">{o.id}</dd>
              </dl>
            </div>
          </section>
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
                기본 마스킹 표시입니다. 원문 열람은 최고 관리자만 사유를 남기고 한 항목씩 가능합니다.
              </p>
            </div>
          </section>
          <section className="adm-panel">
            <div className="adm-panel-head">
              <h2>관련 화면</h2>
            </div>
            <div className="adm-panel-body" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <Link className="adm-link" href={`/admin/review-cases?orderId=${o.id}`}>
                이 주문의 확인 필요 사안
              </Link>
              <Link className="adm-link" href={`/admin/payments?orderId=${o.id}`}>
                이 주문의 결제 목록
              </Link>
              <Link className="adm-link" href={`/admin/refunds?orderId=${o.id}`}>
                이 주문의 환불 목록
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
