"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { useOps } from "../api/context";
import type { BookingDetail, RefundOutcome } from "../api/ops";
import { safeBack } from "../model/back";
import { bookingGuide, type GuideAction } from "../model/booking";
import { formatDateTime, formatWon } from "../model/format";
import { labelOf, PAYMENT_METHOD, PAYMENT_STATUS, REFUND_STATUS, TICKET_STATUS, textOf } from "../model/labels";
import { useAdminSession } from "../shell/session";
import { useAsync } from "../ui/hooks";
import Link from "../ui/link";
import { Callout, ErrorState, LoadingBlock, PageHeader, StatusBadge, useToast } from "../ui/primitives";
import { useQueryState } from "../ui/query-state";
import { useSessionDirectory } from "../ui/sessions";
import { BookingStateBadge, FLAG_LABEL } from "./booking-search";
import { MoveSeatDialog, ReasonAction, RefundWizard } from "./booking-actions";

type Dialog = { kind: "refund" } | { kind: "move"; itemId: string } | { kind: "excess"; paymentId: string; amount: string } | { kind: "process"; refundId: string; amount: string; mode: "process" | "verify" | "retry" } | null;

function excessLeft(b: BookingDetail, paymentId: string): bigint {
  const p = b.payments.find((x) => x.id === paymentId)!;
  let used = BigInt(0);
  for (const r of b.refunds) if (r.paymentId === p.id && r.status !== "FAILED" && r.status !== "WITHDRAWN") used += BigInt(r.totalAmount);
  return BigInt(p.approvedAmount ?? "0") - used;
}

/**
 * 예매 상세(목표 화면 — 데모). 예매자·좌석·결제·환불·좌석 변경·처리 이력을 한 화면에.
 * 결제 용어는 '결제'·'중복 결제' 두 가지만 쓰고, 정상 건에는 구분을 드러내지 않는다(R03).
 */
export function BookingDetailView() {
  const ops = useOps()!;
  const { id } = useParams<{ id: string }>();
  const r = useAsync(() => ops.booking(id), [id]);
  const dir = useSessionDirectory();
  const { can } = useAdminSession();
  const toast = useToast();
  const [dialog, setDialog] = useState<Dialog>(null);
  const back = safeBack(useQueryState().get("from"));

  if (r.status === "error" && !r.data) return <ErrorState error={r.error} onRetry={r.reload} title="예매를 불러오지 못했습니다" />;
  if (!r.data) return <LoadingBlock />;
  const b = r.data;
  const session = dir.byId.get(b.sessionId);
  const canRefund = can("REFUND_REQUEST");
  const canMove = can("SEAT_BLOCK");
  const paid = b.status === "PAID";
  const inflight = new Set(b.refunds.filter((x) => x.status === "REQUESTED" || x.status === "VERIFYING").flatMap((x) => b.refundItems[x.id] ?? []));
  const issued = b.items.filter((i) => i.ticketStatus === "ISSUED" && !inflight.has(i.id));
  const excess = b.payments.filter((p) => p.role === "EXCESS" && p.status === "SUCCEEDED" && excessLeft(b, p.id) > BigInt(0));
  const pendingRefunds = b.refunds.filter((x) => x.status === "REQUESTED" || x.status === "VERIFYING" || x.status === "FAILED");
  const done = (msg: string) => {
    setDialog(null);
    toast(msg);
    r.reload();
  };
  const seatName = (itemId: string) => b.items.find((i) => i.id === itemId)?.seatLabel ?? "—";
  const guide = bookingGuide({ state: b.state, flags: b.flags, openCases: b.openCases, hasRefundVerifyCase: b.openCases.includes("REFUND_VERIFICATION_PENDING") });
  // 금액 구분: 주문 요청 금액 ≠ 결제 승인 금액 ≠ 환불(진행·완료). 미결제 주문은 승인 금액이 없다.
  const approved = b.payments.reduce((a, p) => (p.status === "SUCCEEDED" && p.approvedAmount ? a + BigInt(p.approvedAmount) : a), BigInt(0));
  const refundDone = b.refunds.reduce((a, x) => (x.status === "COMPLETED" ? a + BigInt(x.totalAmount) : a), BigInt(0));
  const refundOpen = b.refunds.reduce((a, x) => (x.status === "REQUESTED" || x.status === "VERIFYING" || x.status === "FAILED" ? a + BigInt(x.totalAmount) : a), BigInt(0));
  const validTickets = b.items.filter((i) => i.ticketStatus === "ISSUED" || i.ticketStatus === "USED").length;
  const unissued = b.items.filter((i) => !i.ticketStatus).length;
  const guideLink: Record<Exclude<GuideAction, "REFUND_PROCESS" | "REFUND_VERIFY" | "REFUND_RETRY" | "EXCESS_RETURN">, { href: string; label: string }> = {
    OPEN_CASES: { href: "/admin/review-cases", label: "확인 필요 사안 보기" },
    OPEN_PAYMENTS: { href: "/admin/payments", label: "결제 내역 보기" },
    OPEN_SYSTEM: { href: "/admin/system", label: "서비스 상태 보기" },
  };

  return (
    <>
      <PageHeader
        crumbs={[{ href: back.href, label: `← ${back.label}` }]}
        title={
          <span style={{ display: "inline-flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            {b.fullName}
            <BookingStateBadge state={b.state} />
            {b.flags.map((f) => (
              <span key={f} className="adm-badge" data-tone={f === "SEAT_CHANGED" ? "blue" : "red"}>
                {FLAG_LABEL[f]}
              </span>
            ))}
          </span>
        }
        description={
          <>
            <span className="mono">{b.orderNumber}</span> · 예매 {formatDateTime(b.createdAt)}
          </>
        }
        actions={
          <>
            <button type="button" className="adm-btn" onClick={r.reload} disabled={r.status === "loading"}>
              새로고침
            </button>
            {canRefund && paid && issued.length > 0 && (
              <button type="button" className="adm-btn adm-btn-primary" onClick={() => setDialog({ kind: "refund" })}>
                취소·환불
              </button>
            )}
          </>
        }
      />

      {guide && (
        <section className="adm-guide" data-tone={guide.tone} aria-label="예외 안내">
          <p className="adm-guide-what">{guide.what}</p>
          <dl>
            <dt>현재 상태</dt>
            <dd>{guide.now}</dd>
            <dt>{guide.operator ? "해야 할 일" : "자동 처리 중"}</dt>
            <dd>{guide.next}</dd>
          </dl>
          {guide.actions.some((a) => a in guideLink) && (
            <div className="adm-row">
              {guide.actions.filter((a): a is keyof typeof guideLink => a in guideLink).map((a) => (
                <Link key={a} className="adm-btn adm-btn-sm" href={guideLink[a].href}>
                  {guideLink[a].label}
                </Link>
              ))}
            </div>
          )}
        </section>
      )}

      {excess.map((p) => (
        <Callout key={p.id} tone="red" title="중복 결제가 있습니다" action={canRefund ? <button type="button" className="adm-btn adm-btn-sm adm-btn-danger" onClick={() => setDialog({ kind: "excess", paymentId: p.id, amount: excessLeft(b, p.id).toString() })}>{formatWon(excessLeft(b, p.id).toString())} 반환</button> : undefined}>
          같은 예매에 결제가 한 번 더 승인됐습니다({formatDateTime(p.approvedAt)}). 고객에게 반환해야 합니다.
        </Callout>
      ))}
      {pendingRefunds.map((x) => (
        <Callout
          key={x.id}
          tone={x.status === "FAILED" ? "red" : x.status === "VERIFYING" ? "blue" : "amber"}
          title={x.status === "FAILED" ? "환불 실패" : x.status === "VERIFYING" ? "환불 결과 확인 중" : "환불 요청"}
          action={
            canRefund ? (
              <button type="button" className="adm-btn adm-btn-sm adm-btn-primary" onClick={() => setDialog({ kind: "process", refundId: x.id, amount: x.totalAmount, mode: x.status === "VERIFYING" ? "verify" : x.status === "FAILED" ? "retry" : "process" })}>
                {x.status === "FAILED" ? "같은 건 다시 처리" : x.status === "VERIFYING" ? "PG 결과 확인" : "환불 처리"}
              </button>
            ) : undefined
          }
        >
          {formatWon(x.totalAmount)} · {(b.refundItems[x.id] ?? []).map(seatName).join(", ") || "결제 반환"}
          {b.refundFailures[x.id] ? ` — ${b.refundFailures[x.id]}` : ""}
        </Callout>
      ))}

      <dl className="adm-summary">
        <div>
          <dt>연락처</dt>
          <dd className="mono">{b.fullPhone}</dd>
        </div>
        <div>
          <dt>회차</dt>
          <dd>
            {session ? `${session.index}회 · ${session.short}` : "—"}
            <small>{session?.show.title ?? ""}</small>
          </dd>
        </div>
        <div>
          <dt>유효 티켓</dt>
          <dd>
            {validTickets} / {b.items.length}석
            {unissued > 0 && <small>미발권 {unissued}석</small>}
          </dd>
        </div>
        <div>
          <dt>주문 금액</dt>
          <dd>{formatWon(b.totalAmount)}</dd>
        </div>
        <div>
          <dt>결제 승인</dt>
          <dd>
            {approved > BigInt(0) ? formatWon(approved.toString()) : <span className="muted">없음</span>}
            {approved > BigInt(0) && approved !== BigInt(b.totalAmount) && b.status !== "PAID" && <small>주문 금액과 다름</small>}
          </dd>
        </div>
        <div>
          <dt>환불</dt>
          <dd>
            {refundDone > BigInt(0) ? `완료 ${formatWon(refundDone.toString())}` : <span className="muted">완료 없음</span>}
            {refundOpen > BigInt(0) && <small>진행·실패 {formatWon(refundOpen.toString())}</small>}
          </dd>
        </div>
      </dl>

      <div className="adm-grid-2">
        <div>
          <section className="adm-panel">
            <div className="adm-panel-head">
              <h2>좌석·티켓</h2>
              <span className="adm-spacer" />
              <Link className="adm-link" href={`/admin/seats?session=${b.sessionId}`} style={{ fontSize: 12.5 }}>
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
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {b.items.map((i) => (
                    <tr key={i.id}>
                      <td style={{ fontWeight: 600 }}>{i.seatLabel}</td>
                      <td className="num">{formatWon(i.price)}</td>
                      <td>{inflight.has(i.id) ? <span className="adm-badge" data-tone="amber">환불 진행 중</span> : i.ticketStatus ? <StatusBadge map={TICKET_STATUS} value={i.ticketStatus} /> : <span className="muted">미발권</span>}</td>
                      <td className="mono">{i.ticketNumber ?? "—"}</td>
                      <td>
                        {canMove && paid && i.ticketStatus === "ISSUED" && !inflight.has(i.id) && (
                          <button type="button" className="adm-btn adm-btn-sm" onClick={() => setDialog({ kind: "move", itemId: i.id })}>
                            좌석 변경
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="adm-panel">
            <div className="adm-panel-head">
              <h2>결제·환불</h2>
            </div>
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>구분</th>
                    <th>상태</th>
                    <th className="num">금액</th>
                    <th>내용</th>
                    <th>시각</th>
                  </tr>
                </thead>
                <tbody>
                  {b.payments.map((p) => (
                    <tr key={p.id}>
                      <td>{p.role === "EXCESS" ? <span className="adm-badge" data-tone="red">중복 결제</span> : "결제"}</td>
                      <td>
                        <StatusBadge map={PAYMENT_STATUS} value={p.status} />
                      </td>
                      <td className="num">{p.approvedAmount ? formatWon(p.approvedAmount) : <span className="muted">요청 {formatWon(p.requestedAmount)}</span>}</td>
                      <td>{[textOf(PAYMENT_METHOD, p.methodType), p.cardCompany, p.easyPayProvider].filter((x) => x && x !== "—").join(" · ") || "—"}</td>
                      <td className="time">{formatDateTime(p.approvedAt ?? p.createdAt)}</td>
                    </tr>
                  ))}
                  {b.payments.length + b.refunds.length === 0 && (
                    <tr>
                      <td colSpan={5} className="muted" style={{ textAlign: "center", padding: "20px 0" }}>
                        결제 시도와 환불 내역이 없습니다.
                      </td>
                    </tr>
                  )}
                  {b.refunds.map((x) => (
                    <tr key={x.id} id={`refund-${x.id}`}>
                      <td>환불</td>
                      <td>
                        <StatusBadge map={REFUND_STATUS} value={x.status} />
                      </td>
                      <td className="num">−{formatWon(x.totalAmount)}</td>
                      <td>{(b.refundItems[x.id] ?? []).map(seatName).join(", ") || "중복 결제 반환"}</td>
                      <td className="time">{formatDateTime(x.completedAt ?? x.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <aside>
          <section className="adm-panel">
            <div className="adm-panel-head">
              <h2>처리 이력</h2>
            </div>
            <div className="adm-panel-body">
              <ol className="adm-timeline">
                {[
                  ...b.moves.map((m) => ({ at: m.at, node: <>좌석 변경 <b>{m.fromLabel} → {m.toLabel}</b><span className="muted"> · {m.adminName} · {m.reason}</span></> })),
                  ...b.refunds.map((x) => ({ at: x.completedAt ?? x.createdAt, node: <>환불 {labelOf(REFUND_STATUS, x.status).label} <b>{formatWon(x.totalAmount)}</b></> })),
                  ...(b.paidAt ? [{ at: b.paidAt, node: <>결제 완료</> }] : []),
                  { at: b.createdAt, node: <>예매 생성</> },
                ]
                  .sort((a, z) => z.at.localeCompare(a.at))
                  .map((e, i) => (
                    <li key={i}>
                      {e.node}
                      <time>{formatDateTime(e.at, true)}</time>
                    </li>
                  ))}
              </ol>
            </div>
          </section>
          <section className="adm-panel">
            <div className="adm-panel-head">
              <h2>예매자 정보 안내</h2>
            </div>
            <div className="adm-panel-body muted" style={{ fontSize: 12.5 }}>
              데모에서는 합의된 목표 정책대로 인증된 관리자에게 이름·연락처 전체를 보여 줍니다(가상 인물). 실제 운영 콘솔은 서버 정책(BE-21) 확정 전까지 가린 값을 유지합니다.
            </div>
          </section>
        </aside>
      </div>

      {dialog?.kind === "refund" && <RefundWizard booking={b} onClose={() => setDialog(null)} onDone={(o: RefundOutcome) => done(o.message)} />}
      {dialog?.kind === "move" &&
        (() => {
          const it = b.items.find((i) => i.id === dialog.itemId)!;
          return <MoveSeatDialog sessionId={b.sessionId} orderItemId={it.id} fromLabel={it.seatLabel ?? ""} price={it.price} onClose={() => setDialog(null)} onDone={done} />;
        })()}
      {dialog?.kind === "excess" && (
        <ReasonAction
          title="중복 결제 반환"
          description={`${formatWon(dialog.amount)}을 고객에게 반환합니다. 데모에서는 실제 결제 취소가 일어나지 않습니다.`}
          confirmLabel="반환하기"
          tone="danger"
          run={(reason) => ops.refundExcess(dialog.paymentId, reason, `${dialog.paymentId}:excess`)}
          onClose={() => setDialog(null)}
          onDone={() => done("중복 결제를 반환했습니다.")}
        />
      )}
      {dialog?.kind === "process" && (
        <ReasonAction
          title={dialog.mode === "verify" ? "PG 환불 결과 확인" : dialog.mode === "retry" ? "실패한 환불 다시 처리" : "환불 처리"}
          description={
            dialog.mode === "verify"
              ? `이미 실행한 ${formatWon(dialog.amount)} PG 취소의 결과를 다시 조회합니다. 환불을 다시 실행하지 않습니다. 데모에서는 취소 완료로 확인됩니다.`
              : dialog.mode === "retry"
                ? `PG가 거절한 같은 환불 건(${formatWon(dialog.amount)})을 다시 처리합니다. 새 환불을 만들지 않습니다. 데모에서는 실제 결제 취소가 일어나지 않습니다.`
                : `${formatWon(dialog.amount)} 환불을 처리합니다. 데모에서는 실제 결제 취소가 일어나지 않습니다.`
          }
          confirmLabel={dialog.mode === "verify" ? "결과 확인" : "처리하기"}
          run={(reason) => ops.processRefund(dialog.refundId, reason)}
          onClose={() => setDialog(null)}
          onDone={() => done("환불을 처리했습니다.")}
        />
      )}
    </>
  );
}
