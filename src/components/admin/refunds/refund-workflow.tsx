"use client";

import { Select } from "../ui/select";
import { useAdminApi } from "../api/context";
import { useState } from "react";
import { INTAKE_CHANNELS, INTAKE_PHYSICAL, type RefundIntakeBody } from "../api/endpoints";
import type { RefundRow, RefundVerifyResult } from "../api/types";
import { describeError } from "../model/errors";
import { formatDateTime, formatWon, kstLocalToIso, nowKstLocal, reasonError } from "../model/format";
import { INTAKE_CHANNEL, INTAKE_PHYSICAL_LABEL, REASON_TEXT, REFUND_STATUS, REFUND_TYPE } from "../model/labels";
import { refundActions, refundSteps, type RefundAction } from "../model/refund";
import { useAsync, useMutation } from "../ui/hooks";
import { Callout, ConfirmDialog, IdText, ReasonField, StatusBadge, useToast } from "../ui/primitives";
import { useAdminSession } from "../shell/session";

const ACTION_LABEL: Record<RefundAction, string> = {
  INTAKE: "접수·미사용 확인 기록",
  APPROVE: "환불 승인",
  PG_EXECUTED: "PG 취소 실행 기록",
  VERIFY: "PG 결과 검증",
  WITHDRAW: "요청 철회",
};

/**
 * 환불 1건의 처리 흐름(Phase 1 수동 환불, D-007):
 * 요청 → (좌석) 접수·미사용 확인 → 최고 관리자 승인 → [외부] 토스 상점관리자에서 실제 취소 → PG 실행 기록 → 서버 PG 검증 → 완료/실패.
 * 콘솔은 PG 취소를 직접 실행하지 않는다(자동 환불 아님). 운영자 입력만으로 완료 처리하지 않는다.
 * 모든 작업 후 주문을 다시 조회해 서버 상태로 결과를 확인한다(onChanged).
 */
export function RefundWorkflow({ refund, onChanged, disabled = false }: { refund: RefundRow; onChanged: () => void; disabled?: boolean }) {
  const api = useAdminApi();
  const { can } = useAdminSession();
  const toast = useToast();
  const audit = useAsync(
    () => (can("AUDIT_READ") ? api.auditLogs({ targetId: refund.id, limit: 100 }).then((p) => p.items) : Promise.resolve(null)),
    [refund.id, refund.status],
  );
  const auditRows = audit.status === "ready" ? audit.data : null;
  const steps = refundSteps(refund, auditRows);
  const actions = refundActions(refund, steps, can);
  const [open, setOpen] = useState<RefundAction | null>(null);
  const [verifyResult, setVerifyResult] = useState<RefundVerifyResult | null>(null);

  const done = (msg: string) => {
    toast(msg);
    setOpen(null);
    audit.reload();
    onChanged();
  };

  return (
    <div style={{ padding: "12px 14px", borderTop: "1px solid var(--adm-line)" }} id={`refund-${refund.id}`}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 10 }}>
        <strong>{REFUND_TYPE[refund.refundType] ?? refund.refundType}</strong>
        <StatusBadge map={REFUND_STATUS} value={refund.status} />
        <span className="num">{formatWon(refund.totalAmount)}</span>
        <span className="muted" style={{ fontSize: 12.5 }}>
          요청 {formatDateTime(refund.createdAt)} · 환불 <IdText id={refund.id} /> · 결제 <IdText id={refund.paymentId} href={`/admin/payments/${refund.paymentId}`} />
        </span>
      </div>
      <ol className="adm-steps" aria-label="처리 단계">
        {steps.map((s) => (
          <li key={s.key} data-state={s.state} title={s.state === "unknown" ? "감사 로그 열람 권한이 없어 확인할 수 없습니다" : undefined}>
            {s.state === "done" ? "✓ " : s.state === "unknown" ? "? " : ""}
            {s.label}
          </li>
        ))}
      </ol>
      {steps.some((s) => s.state === "unknown") && <p className="muted" style={{ margin: "0 0 10px", fontSize: 12.5 }}>접수·승인 기록은 감사 로그 권한(최고 관리자)으로만 확인됩니다. 순서가 맞지 않으면 서버가 거부합니다.</p>}
      {refund.status === "VERIFYING" && (
        <Callout tone="amber">
          PG 취소 실행이 기록되었습니다. 서버의 PG 조회로 실제 취소가 확인되기 전에는 완료로 처리되지 않으며, 고객에게 환불 완료를 안내하지 마세요.
        </Callout>
      )}
      {verifyResult && (
        <VerifyResultView
          result={verifyResult}
          refundId={refund.id}
          onSelected={(r) => {
            // 후보 선택 후의 서버 응답으로 화면을 바꾼다(이전 '후보 선택' 결과를 그대로 두지 않는다).
            setVerifyResult((prev) => latestVerifyResult(prev, r));
            done(verifyToast(r));
          }}
        />
      )}
      {actions.length > 0 && refund.status !== "VERIFYING" && <p className="adm-next">다음 단계: {ACTION_LABEL[actions[0]]}</p>}
      {actions.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {actions.map((a) => (
            <button key={a} type="button" className={`adm-btn adm-btn-sm ${a === "WITHDRAW" ? "adm-btn-ghost" : a === actions[0] ? "adm-btn-primary" : ""}`} onClick={() => setOpen(a)} disabled={disabled} title={disabled ? "최신 정보를 다시 불러온 뒤 진행하세요" : undefined}>
              {ACTION_LABEL[a]}
            </button>
          ))}
        </div>
      )}
      {open === "INTAKE" && <IntakeDialog refund={refund} onClose={() => setOpen(null)} onDone={() => done("접수·미사용 확인을 기록했습니다.")} />}
      {open === "APPROVE" && (
        <SimpleAction
          title="환불 승인"
          description={`${formatWon(refund.totalAmount)} 환불 요청을 승인합니다. 승인은 감사 로그에 남으며, 승인 후 토스 상점관리자에서 실제 취소를 실행할 수 있습니다.`}
          confirmLabel="승인"
          run={() => api.refundApprove(refund.id)}
          onClose={() => setOpen(null)}
          onDone={(r) => done(r.changed ? "환불을 승인했습니다." : "이미 승인된 요청입니다.")}
        />
      )}
      {open === "PG_EXECUTED" && <PgExecutedDialog refund={refund} onClose={() => setOpen(null)} onDone={(changed) => done(changed ? "PG 취소 실행을 기록했습니다. 검증을 진행하세요." : "이미 같은 내용으로 기록되어 있습니다.")} />}
      {open === "VERIFY" && (
        <SimpleAction
          title="PG 결과 검증"
          description="서버가 PG에서 취소 거래를 조회해 금액·결제를 대조합니다. 콘솔에서 입력한 내용만으로는 완료되지 않습니다."
          confirmLabel="검증 요청"
          run={() => api.refundVerify(refund.id)}
          onClose={() => setOpen(null)}
          onDone={(r) => {
            setVerifyResult((prev) => latestVerifyResult(prev, r));
            done(verifyToast(r));
          }}
        />
      )}
      {open === "WITHDRAW" && <WithdrawDialog refund={refund} onClose={() => setOpen(null)} onDone={(changed) => done(changed ? "환불 요청을 철회했습니다." : "이미 철회된 요청입니다.")} />}
    </div>
  );
}

function SimpleAction<R>({ title, description, confirmLabel, run, onClose, onDone }: { title: string; description: string; confirmLabel: string; run: () => Promise<R>; onClose: () => void; onDone: (r: R) => void }) {
  const m = useMutation(run);
  return (
    <ConfirmDialog
      title={title}
      description={description}
      confirmLabel={confirmLabel}
      busy={m.busy}
      error={m.error}
      onClose={onClose}
      onConfirm={async () => {
        const r = await m.run();
        if (r.ok) onDone(r.value);
      }}
    />
  );
}

function IntakeDialog({ refund, onClose, onDone }: { refund: RefundRow; onClose: () => void; onDone: () => void }) {
  const api = useAdminApi();
  const [received, setReceived] = useState(nowKstLocal());
  const [channel, setChannel] = useState<RefundIntakeBody["channel"]>("KAKAO_CHANNEL");
  const [physical, setPhysical] = useState<RefundIntakeBody["physicalStatus"]>("NOT_COLLECTED_CONFIRMED");
  const [verified, setVerified] = useState(false);
  const iso = kstLocalToIso(received);
  const m = useMutation(() => api.refundIntake(refund.id, { receivedAt: iso!, channel, physicalStatus: physical, customerVerified: true }));
  return (
    <ConfirmDialog
      title="환불 접수·미사용 확인"
      description="실제 고객 요청 접수 시각과, 대상 좌석의 종이 티켓이 사용되지 않았음을 발권 대장과 대조한 결과를 기록합니다. 기록 후에는 수정할 수 없습니다(철회 후 재요청)."
      confirmLabel="기록"
      busy={m.busy}
      error={m.error}
      confirmDisabled={!iso || !verified}
      onClose={onClose}
      onConfirm={async () => {
        const r = await m.run();
        if (r.ok) onDone();
      }}
    >
      <div className="adm-field">
        <label htmlFor="in-at">고객 요청 접수 시각 (한국 시간)</label>
        <input id="in-at" type="datetime-local" className="adm-input" value={received} onChange={(e) => setReceived(e.target.value)} />
        <span className="adm-hint">메시지를 읽은 시각이 아니라 고객이 요청을 보낸 시각입니다. 결제 후·공연 시작 전이어야 합니다.</span>
        {!iso && <span className="adm-hint" style={{ color: "var(--adm-red-fg)" }}>올바른 시각을 입력하세요.</span>}
      </div>
      <div className="adm-field">
        <label htmlFor="in-ch">접수 채널</label>
        <Select id="in-ch" className="adm-select" value={channel} onChange={(e) => setChannel(e.target.value as RefundIntakeBody["channel"])}>
          {INTAKE_CHANNELS.map((c) => (
            <option key={c} value={c}>
              {INTAKE_CHANNEL[c]}
            </option>
          ))}
        </Select>
      </div>
      <div className="adm-field">
        <label htmlFor="in-ph">실물 티켓 확인</label>
        <Select id="in-ph" className="adm-select" value={physical} onChange={(e) => setPhysical(e.target.value as RefundIntakeBody["physicalStatus"])}>
          {INTAKE_PHYSICAL.map((p) => (
            <option key={p} value={p}>
              {INTAKE_PHYSICAL_LABEL[p]}
            </option>
          ))}
        </Select>
      </div>
      <label className="adm-check">
        <input type="checkbox" checked={verified} onChange={(e) => setVerified(e.target.checked)} />
        <span>요청자가 예매자 본인임을 확인했습니다(주문번호·예매 정보 대조). 신분증·카드 정보는 받지 않았습니다.</span>
      </label>
    </ConfirmDialog>
  );
}

function PgExecutedDialog({ refund, onClose, onDone }: { refund: RefundRow; onClose: () => void; onDone: (changed: boolean) => void }) {
  const api = useAdminApi();
  const [providerRefundId, setProviderRefundId] = useState("");
  const valid = providerRefundId === "" || /^[\x21-\x7e]{1,200}$/.test(providerRefundId);
  const m = useMutation(() => api.refundPgExecuted(refund.id, providerRefundId || undefined));
  return (
    <ConfirmDialog
      title="PG 취소 실행 기록"
      description={`토스 상점관리자에서 ${formatWon(refund.totalAmount)} 취소를 이미 실행한 경우에만 기록하세요. 기록 후에는 요청을 철회할 수 없고, 서버 검증 전까지 '검증 중' 상태로 유지됩니다.`}
      confirmLabel="실행 기록"
      tone="danger"
      confirmPhrase="취소 실행 완료"
      busy={m.busy}
      error={m.error}
      confirmDisabled={!valid}
      onClose={onClose}
      onConfirm={async () => {
        const r = await m.run();
        if (r.ok) onDone(r.value.changed);
      }}
    >
      <Callout tone="amber" title="이 콘솔은 PG 취소를 실행하지 않습니다.">
        실제 환불은 외부 PG 관리자 화면에서 이루어지며, 이 기록은 그 사실을 남기고 서버 검증을 시작하기 위한 것입니다.
      </Callout>
      <div className="adm-field">
        <label htmlFor="pg-id">PG 취소 거래 키 (선택)</label>
        <input id="pg-id" className="adm-input mono" value={providerRefundId} maxLength={200} onChange={(e) => setProviderRefundId(e.target.value.trim())} autoComplete="off" />
        <span className="adm-hint">상점관리자에서 확인되면 입력합니다. 비워 두면 검증 단계에서 서버가 찾은 후보 중에서 선택합니다.</span>
        {!valid && <span className="adm-hint" style={{ color: "var(--adm-red-fg)" }}>공백 없는 영문·숫자·기호 200자 이내여야 합니다.</span>}
      </div>
    </ConfirmDialog>
  );
}

function WithdrawDialog({ refund, onClose, onDone }: { refund: RefundRow; onClose: () => void; onDone: (changed: boolean) => void }) {
  const api = useAdminApi();
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const err = reasonError(reason);
  const m = useMutation(() => api.refundWithdraw(refund.id, reason.trim()));
  return (
    <ConfirmDialog
      title="환불 요청 철회"
      description="PG 취소를 실행하기 전의 요청만 철회할 수 있습니다. 이미 PG에서 취소했다면 철회하지 말고 실행 기록을 남기세요."
      confirmLabel="철회"
      tone="danger"
      busy={m.busy}
      error={m.error}
      onClose={onClose}
      onConfirm={async () => {
        setTouched(true);
        if (err) return;
        const r = await m.run();
        if (r.ok) onDone(r.value.changed);
      }}
    >
      <ReasonField value={reason} onChange={setReason} label="철회 사유" error={touched ? err : null} />
    </ConfirmDialog>
  );
}

/** 검증 응답이 오면 항상 그 응답을 최신 결과로 쓴다(응답이 없으면 이전 결과 유지). */
export function latestVerifyResult(prev: RefundVerifyResult | null, next: RefundVerifyResult | null | undefined): RefundVerifyResult | null {
  return next ?? prev;
}

export function verifyToast(r: RefundVerifyResult): string {
  switch (r.kind) {
    case "SETTLED":
    case "ALREADY_COMPLETED":
      return "환불 완료가 확인되었습니다.";
    case "EVIDENCE_MATCHED":
      return "선택한 취소 거래가 확인되었습니다. 결과를 확인하세요.";
    case "SELECT_CANDIDATE":
      return "취소 거래 후보를 선택해야 합니다.";
    default:
      return "검증이 보류되었습니다. 사유를 확인하세요.";
  }
}

function VerifyResultView({ result, refundId, onSelected }: { result: RefundVerifyResult; refundId: string; onSelected: (r: RefundVerifyResult) => void }) {
  const api = useAdminApi();
  const [choice, setChoice] = useState<string | null>(null);
  const m = useMutation((id: string) => api.refundVerify(refundId, id));
  if (result.kind === "SETTLED" || result.kind === "ALREADY_COMPLETED") return <Callout tone="green">PG 조회로 취소가 확인되어 환불이 완료되었습니다.</Callout>;
  if (result.kind === "EVIDENCE_MATCHED") return <Callout tone="blue">취소 거래가 확인되었지만 최종 정산은 아직 진행되지 않았습니다(검증 중 유지).</Callout>;
  if (result.kind === "PENDING")
    return (
      <Callout tone="amber" title="검증 보류">
        {REASON_TEXT[result.reason] ?? `사유 코드: ${result.reason}`}
      </Callout>
    );
  return (
    <div className="adm-callout" data-tone="blue">
      <div style={{ width: "100%" }}>
        <strong>금액이 일치하는 취소 거래 후보가 있습니다.</strong> 상점관리자 화면과 대조해 실제로 실행한 거래를 선택하세요(후보가 하나여도 직접 선택해야 합니다).
        <div style={{ display: "flex", flexDirection: "column", gap: 6, margin: "10px 0" }}>
          {result.ids.map((id) => (
            <label key={id} className="adm-check">
              <input type="radio" name={`cand-${refundId}`} checked={choice === id} onChange={() => setChoice(id)} />
              <span className="mono">{id}</span>
            </label>
          ))}
        </div>
        <button
          type="button"
          className="adm-btn adm-btn-sm adm-btn-primary"
          disabled={!choice || m.busy}
          onClick={async () => {
            if (!choice) return;
            const r = await m.run(choice);
            if (r.ok) onSelected(r.value);
          }}
        >
          {m.busy ? "검증 중…" : "선택한 거래로 검증"}
        </button>
        {m.error != null && <p style={{ margin: "8px 0 0", color: "var(--adm-red-fg)" }}>{describeError(m.error)}</p>}
      </div>
    </div>
  );
}
