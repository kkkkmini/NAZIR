"use client";

/**
 * 데모(목표 경험) 예매 작업 대화상자: 좌석 취소·환불, 중복 결제 반환, 환불 처리, 좌석 이동.
 * 모두 OpsApi를 통해 저장소 상태를 바꾸고, 완료 뒤 호출자가 다시 조회해 결과를 보여 준다.
 */
import { Select } from "../ui/select";
import { useMemo, useState } from "react";
import { useAdminApi, useOps } from "../api/context";
import { newIdempotencyKey } from "../api/client";
import type { BookingDetail, RefundOutcome, RefundQuote } from "../api/ops";
import { describeError } from "../model/errors";
import { formatWon } from "../model/format";
import { useAsync } from "../ui/hooks";
import { Callout, ConfirmDialog, Modal, ReasonField } from "../ui/primitives";

const reasonOk = (r: string) => r.trim().length >= 2;

/* ───────── 좌석 취소·환불(단계형) ───────── */
export function RefundWizard({ booking, onClose, onDone }: { booking: BookingDetail; onClose: () => void; onDone: (r: RefundOutcome) => void }) {
  const ops = useOps()!;
  // 진행 중(요청·결과 확인 중)이거나 실패한 환불 건에 묶인 좌석은 새 환불 대상에서 뺀다 — 실패 건은 그 건을 다시 처리한다(이중 환불 방지).
  const refunding = useMemo(() => new Set(booking.refunds.filter((r) => r.status === "REQUESTED" || r.status === "VERIFYING").flatMap((r) => booking.refundItems[r.id] ?? [])), [booking]);
  const failed = useMemo(() => new Set(booking.refunds.filter((r) => r.status === "FAILED").flatMap((r) => booking.refundItems[r.id] ?? [])), [booking]);
  const eligible = booking.items.filter((i) => i.ticketStatus === "ISSUED" && !refunding.has(i.id) && !failed.has(i.id));
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [picked, setPicked] = useState<string[]>(eligible.length === 1 ? [eligible[0].id] : []);
  const [reason, setReason] = useState("");
  const [quote, setQuote] = useState<RefundQuote | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [key] = useState(newIdempotencyKey);

  async function toQuote() {
    setBusy(true);
    setError(null);
    try {
      setQuote(await ops.refundQuote(booking.id, picked));
      setStep(2);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  async function submit() {
    setBusy(true);
    setError(null);
    try {
      onDone(await ops.refundSeats(booking.id, { itemIds: picked, reason: reason.trim() }, key));
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }

  const footer = (
    <>
      <button type="button" className="adm-btn" data-close onClick={step === 1 ? onClose : () => setStep((s) => (s - 1) as 1 | 2)} disabled={busy}>
        {step === 1 ? "닫기" : "이전"}
      </button>
      {step === 1 && (
        <button type="button" className="adm-btn adm-btn-primary" onClick={toQuote} disabled={busy || picked.length === 0}>
          {busy ? "계산 중…" : `${picked.length}석 환불 금액 보기`}
        </button>
      )}
      {step === 2 && (
        <button type="button" className="adm-btn adm-btn-primary" onClick={() => setStep(3)} disabled={!quote?.refundable || !reasonOk(reason)}>
          다음: 확인
        </button>
      )}
      {step === 3 && (
        <button type="button" className="adm-btn adm-btn-danger" onClick={submit} disabled={busy}>
          {busy ? "처리 중…" : `${formatWon(quote?.net)} 환불하기`}
        </button>
      )}
    </>
  );

  return (
    <Modal title="좌석 취소·환불" description={`단계 ${step}/3 · ${["좌석 선택", "금액·사유", "최종 확인"][step - 1]}`} onClose={onClose} busy={busy} footer={footer}>
      {step === 1 &&
        (eligible.length === 0 ? (
          <Callout tone="amber">취소할 수 있는 좌석이 없습니다. 이미 환불됐거나, 환불이 진행 중이거나, 실패한 환불 건이 남아 있습니다.</Callout>
        ) : (
          <fieldset className="adm-checklist">
            <legend>취소할 좌석</legend>
            {booking.items.map((i) => {
              const ok = eligible.some((e) => e.id === i.id);
              return (
                <label key={i.id} data-disabled={!ok || undefined}>
                  <input
                    type="checkbox"
                    disabled={!ok}
                    checked={picked.includes(i.id)}
                    onChange={(e) => setPicked((p) => (e.target.checked ? [...p, i.id] : p.filter((x) => x !== i.id)))}
                  />
                  <b>{i.seatLabel}</b>
                  <span className="muted">{formatWon(i.price)}</span>
                  {!ok && <span className="muted">{i.ticketStatus === "VOID" ? "환불 완료" : refunding.has(i.id) ? "환불 진행 중" : failed.has(i.id) ? "실패한 환불 건 — 그 건을 다시 처리" : "취소 불가"}</span>}
                </label>
              );
            })}
          </fieldset>
        ))}
      {step === 2 && quote && (
        <>
          <dl className="adm-calc">
            <dt>취소 좌석</dt>
            <dd>{quote.items.map((i) => i.seatLabel).join(", ")}</dd>
            <dt>좌석 금액</dt>
            <dd>{formatWon(quote.gross)}</dd>
            <dt>취소 수수료</dt>
            <dd>−{formatWon(quote.fee)}</dd>
            <dt>
              <b>환불 금액</b>
            </dt>
            <dd>
              <b>{formatWon(quote.net)}</b>
            </dd>
          </dl>
          <p className="adm-hint">{quote.feeNote}</p>
          <Callout tone="amber">수수료 규칙은 확정되지 않은 가상 예시입니다. 실제 운영에는 적용되지 않습니다.</Callout>
          {!quote.refundable && <Callout tone="red">{quote.blockedReason}</Callout>}
          <ReasonField value={reason} onChange={setReason} label="환불 사유(필수)" hint="작업 기록에 남습니다. 예: 고객 일정 변경으로 취소 요청" />
        </>
      )}
      {step === 3 && quote && (
        <Callout tone="red" title="되돌릴 수 없습니다">
          {quote.items.length}석({quote.items.map((i) => i.seatLabel).join(", ")})의 티켓이 무효가 되고, 좌석은 다시 판매 가능해지며, {formatWon(quote.net)}을 환불합니다. 데모에서는 실제 결제 취소가
          일어나지 않습니다.
        </Callout>
      )}
      {error != null && <Callout tone="red">{describeError(error)}</Callout>}
    </Modal>
  );
}

/* ───────── 사유 하나로 끝나는 작업(중복 결제 반환·환불 다시 처리) ───────── */
export function ReasonAction({ title, description, confirmLabel, run, onClose, onDone, tone = "primary", noReason = false }: { title: string; description: string; confirmLabel: string; run: (reason: string) => Promise<RefundOutcome | unknown>; onClose: () => void; onDone: () => void; tone?: "primary" | "danger"; noReason?: boolean }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <ConfirmDialog
      title={title}
      description={description}
      confirmLabel={confirmLabel}
      tone={tone}
      busy={busy}
      error={error}
      confirmDisabled={!noReason && !reasonOk(reason)}
      onClose={onClose}
      onConfirm={async () => {
        setBusy(true);
        setError(null);
        try {
          await run(reason.trim());
          onDone();
        } catch (e) {
          setError(e);
          setBusy(false);
        }
      }}
    >
      {!noReason && <ReasonField value={reason} onChange={setReason} label="사유(필수)" />}
    </ConfirmDialog>
  );
}

/* ───────── 좌석 이동 ───────── */
export function MoveSeatDialog({ sessionId, orderItemId, fromLabel, price, initialTarget, live, onClose, onDone }: { sessionId: string; orderItemId: string; fromLabel: string; price: string; initialTarget?: string; live?: {orderId:string;fromSeatId:string;excludedSeatIds:string[]}; onClose: () => void; onDone: (msg: string) => void }) {
  const api = useAdminApi();
  const ops = useOps();
  const seats = useAsync(() => api.sessionSeats(sessionId), [sessionId]);
  const [target, setTarget] = useState(initialTarget ?? "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [key] = useState(newIdempotencyKey);
  const originalPrice = live ? seats.data?.seats.find(s=>s.id===live.fromSeatId)?.price : price;
  const options = (seats.data?.seats ?? []).filter((s) => s.displayStatus === "AVAILABLE" && !s.hasLiveHold && s.price === originalPrice && !live?.excludedSeatIds.includes(s.id));
  const to = options.find((s) => s.id === target);

  return (
    <ConfirmDialog
      title="좌석 변경"
      description="같은 회차·같은 가격의 판매 가능 좌석으로만 바꿀 수 있습니다."
      confirmLabel="좌석 변경"
      busy={busy}
      error={error}
      confirmDisabled={!to || !reasonOk(reason) || reason.trim().length>200 || seats.status!=="ready"}
      onClose={onClose}
      onConfirm={async () => {
        setBusy(true);
        setError(null);
        try {
          const r = live ? await api.movePaidSeat(live.orderId,{orderItemId,fromSeatId:live.fromSeatId,toSeatId:target,reason:reason.trim()}) : await ops!.moveSeat({ orderItemId, toSeatId: target, reason: reason.trim() }, key);
          onDone(`${r.from} → ${r.to}로 변경했습니다. 새 티켓 번호 ${r.ticketNumber}`);
        } catch (e) {
          setError(e);
          setBusy(false);
        }
      }}
    >
      {seats.status==="error"&&<div className="adm-field"><p>좌석을 불러오지 못했습니다.</p><button type="button" className="adm-btn" onClick={seats.reload}>다시 불러오기</button></div>}
      <div className="adm-field">
        <label htmlFor="move-target">바꿀 좌석</label>
        <Select id="move-target" className="adm-select" value={target} onChange={(e) => setTarget(e.target.value)} disabled={!seats.data}>
          <option value="">{seats.data ? `선택(판매 가능 ${options.length}석)` : "좌석 불러오는 중…"}</option>
          {options.map((s) => (
            <option key={s.id} value={s.id}>
              {s.seatLabel}
            </option>
          ))}
        </Select>
      </div>
      <div className="adm-compare" aria-live="polite">
        <div>
          <small>현재</small>
          <b>{fromLabel}</b>
        </div>
        <span aria-hidden="true">→</span>
        <div>
          <small>변경 후</small>
          <b>{to?.seatLabel ?? "—"}</b>
        </div>
      </div>
      <p className="adm-hint">기존 좌석은 판매 가능으로 돌아가고 새 티켓 번호가 발급됩니다. 결제 금액과 할인은 유지됩니다.</p>
      <ReasonField value={reason} onChange={setReason} label="변경 사유(필수)" hint="작업 기록에 남습니다. 예: 시야 방해로 고객 요청" />
    </ConfirmDialog>
  );
}
