"use client";

import { Select } from "../ui/select";
import { useAdminApi } from "../api/context";
import { useState } from "react";

import { newIdempotencyKey } from "../api/client";
import type { OrderDetail, RefundCreated } from "../api/types";
import { outcomeUncertain } from "../model/errors";
import { formatWon, reasonError } from "../model/format";
import { labelOf, TICKET_STATUS } from "../model/labels";
import { buildSeatRefund, excessAmountError, excessPayments, MAX_SEAT_ITEMS, primaryPayments, refundableBalance, seatItemEligibility, seatRefundTotal } from "../model/refund";
import { useMutation } from "../ui/hooks";
import { Badge, Callout, ConfirmDialog, ReasonField } from "../ui/primitives";

/**
 * 환불 요청 기록 (POST /admin/orders/{id}/refunds, REQUESTED 생성).
 * - 이 단계는 돈을 움직이지 않는다: PG 취소·티켓·좌석·한도 변경 없음.
 * - Idempotency-Key는 대화상자를 열 때 한 번 만들어, 같은 제출의 재시도(네트워크 오류 등)에 그대로 쓴다.
 */
export function RefundRequestDialog({ order, onClose, onCreated }: { order: OrderDetail; onClose: () => void; onCreated: (r: RefundCreated) => void }) {
  const api = useAdminApi();
  const primaries = primaryPayments(order);
  const excesses = excessPayments(order);
  const [type, setType] = useState<"SEAT" | "PAYMENT_EXCESS">(primaries.length ? "SEAT" : "PAYMENT_EXCESS");
  const [paymentId, setPaymentId] = useState<string>((primaries[0] ?? excesses[0])?.id ?? "");
  const [selected, setSelected] = useState<string[]>([]);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [idemKey] = useState(newIdempotencyKey);
  const [uncertain, setUncertain] = useState(false);

  const paymentChoices = type === "SEAT" ? primaries : excesses;
  const payment = paymentChoices.find((p) => p.id === paymentId) ?? null;
  const balance = payment ? refundableBalance(payment, order.refunds) : null;
  const total = type === "SEAT" ? seatRefundTotal(order, selected) : amount.trim();
  const reasonErr = reasonError(reason);
  const amountErr = type === "PAYMENT_EXCESS" ? excessAmountError(amount, balance) : null;
  const seatErr = type === "SEAT" && (selected.length === 0 ? "환불할 좌석을 선택하세요." : selected.length > MAX_SEAT_ITEMS ? `한 번에 ${MAX_SEAT_ITEMS}좌석까지 요청할 수 있습니다.` : null);
  const overBalance = type === "SEAT" && balance !== null && /^\d+$/.test(total) && BigInt(total) > balance;
  const invalid = !payment || !!reasonErr || !!amountErr || !!seatErr || overBalance;

  const body = buildBody();
  function buildBody() {
    if (!payment) return null;
    try {
      return type === "SEAT"
        ? buildSeatRefund(order, { paymentId: payment.id, itemIds: selected, reason })
        : { paymentId: payment.id, refundType: "PAYMENT_EXCESS" as const, amount: Number(amount.trim()), reason: reason.trim() };
    } catch {
      return null;
    }
  }

  const m = useMutation(() => api.createRefund(order.id, body!, idemKey));

  if (!primaries.length && !excesses.length) {
    return (
      <ConfirmDialog title="환불 요청" confirmLabel="확인" busy={false} onConfirm={onClose} onClose={onClose}>
        <Callout tone="amber">승인된 결제가 없어 환불을 요청할 수 없습니다.</Callout>
      </ConfirmDialog>
    );
  }

  return (
    <ConfirmDialog
      title="환불 요청 기록"
      description="요청만 기록합니다. 실제 결제 취소는 최고 관리자 승인 후 토스 상점관리자에서 실행하고, 그 결과를 콘솔에서 기록·검증합니다."
      confirmLabel={`${formatWon(total || "0")} 환불 요청`}
      busy={m.busy}
      error={m.error}
      confirmDisabled={invalid || !body}
      onClose={onClose}
      onConfirm={async () => {
        setTouched(true);
        if (invalid || !body) return;
        const r = await m.run();
        if (r.ok) onCreated(r.value);
        else setUncertain(outcomeUncertain(r.error));
      }}
    >
      {excesses.length > 0 && primaries.length > 0 && (
        <div className="adm-field">
          <span className="adm-field-label">환불 유형</span>
          <div className="adm-chips">
            {(["SEAT", "PAYMENT_EXCESS"] as const).map((t) => (
              <button
                key={t}
                type="button"
                className="adm-chip"
                aria-pressed={type === t}
                onClick={() => {
                  setType(t);
                  setPaymentId((t === "SEAT" ? primaries[0] : excesses[0])?.id ?? "");
                }}
              >
                {t === "SEAT" ? "좌석 환불" : "중복·초과 결제 환불"}
              </button>
            ))}
          </div>
        </div>
      )}
      {paymentChoices.length > 1 && (
        <div className="adm-field">
          <label htmlFor="rf-payment">결제</label>
          <Select id="rf-payment" className="adm-select" value={paymentId} onChange={(e) => setPaymentId(e.target.value)}>
            {paymentChoices.map((p) => (
              <option key={p.id} value={p.id}>
                {p.id.slice(0, 8)} · 승인 {formatWon(p.approvedAmount)}
              </option>
            ))}
          </Select>
        </div>
      )}
      {payment && (
        <p className="muted" style={{ margin: "0 0 12px", fontSize: 12.5 }}>
          결제 {payment.id.slice(0, 8)} · 승인 {formatWon(payment.approvedAmount)} · 환불 가능 잔액 {balance === null ? "확인 불가" : formatWon(balance.toString())}
        </p>
      )}
      {type === "SEAT" ? (
        <div className="adm-field">
          <span className="adm-field-label">환불 좌석 (좌석 가격 전액 · Phase 1 수수료 없음)</span>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <tbody>
                {order.items.map((item) => {
                  const el = seatItemEligibility(order, item);
                  const checked = selected.includes(item.id);
                  return (
                    <tr key={item.id}>
                      <td style={{ width: 32 }}>
                        <input
                          type="checkbox"
                          aria-label={`${item.seatLabel ?? item.svgSeatId} 선택`}
                          disabled={!el.ok}
                          checked={checked}
                          onChange={(e) => setSelected((s) => (e.target.checked ? [...s, item.id] : s.filter((x) => x !== item.id)))}
                        />
                      </td>
                      <td>{item.seatLabel ?? item.svgSeatId}</td>
                      <td>
                        <Badge tone={labelOf(TICKET_STATUS, item.ticketStatus).tone}>{labelOf(TICKET_STATUS, item.ticketStatus).label}</Badge>
                      </td>
                      <td className="num">{formatWon(item.price)}</td>
                      <td className="muted">{el.ok ? "" : el.reason}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <span className="adm-hint">이미 다른 환불에 포함된 좌석은 서버가 거부합니다. 사용·무효 티켓은 일반 환불 대상이 아닙니다.</span>
          {touched && seatErr && <span className="adm-hint" style={{ color: "var(--adm-red-fg)" }}>{seatErr}</span>}
          {overBalance && <span className="adm-hint" style={{ color: "var(--adm-red-fg)" }}>환불 가능 잔액을 초과합니다.</span>}
        </div>
      ) : (
        <div className="adm-field">
          <label htmlFor="rf-amount">환불 금액(원)</label>
          <input id="rf-amount" className="adm-input num" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ""))} />
          {(touched || amount) && amountErr && <span className="adm-hint" style={{ color: "var(--adm-red-fg)" }}>{amountErr}</span>}
        </div>
      )}
      <ReasonField value={reason} onChange={setReason} label="요청 사유" error={touched ? reasonErr : null} />
      {uncertain && (
        <Callout tone="amber" title="결과를 확인하지 못했습니다.">
          같은 요청 키로 다시 제출하면 중복 생성 없이 처리 결과를 받습니다. 닫기 전에 다시 시도하거나, 주문 화면을 새로고침해 환불 목록을 확인하세요.
        </Callout>
      )}
    </ConfirmDialog>
  );
}
