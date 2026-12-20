"use client";

import { Select } from "../ui/select";
import { useAdminApi } from "../api/context";
import { useState } from "react";
import { ACCOUNT_CONTROL_REASONS, type AccountControlReason } from "../api/endpoints";
import { UUID_RE } from "../model/format";
import { ACCOUNT_REASON, textOf } from "../model/labels";
import { ROLE_LABEL } from "../model/permissions";
import { useAdminSession } from "../shell/session";
import { useMutation } from "../ui/hooks";
import { Badge, Callout, ConfirmDialog, PageHeader } from "../ui/primitives";
import { AdminAccounts, SettingsTabs } from "./ops-settings";
import { SettingsPane } from "./settings-modal";

/**
 * 관리자 설정: 내 계정, 이메일 인증, (최고 관리자) 계정 제어.
 * 관리자 계정 목록·생성·역할 변경 API는 없다(BE-06·07) — 화면에 버튼을 두지 않는다.
 */
export function SettingsView({manualTransfer=false}:{manualTransfer?:boolean}={}) {
  const { me, can } = useAdminSession();
  if(manualTransfer)return <SettingsPane tab="account"/>;
  return (
    <>
      <PageHeader title="설정" />
      <SettingsTabs />
      <section className="adm-panel">
        <div className="adm-panel-head">
          <h2>내 계정</h2>
        </div>
        <div className="adm-panel-body">
          <dl className="adm-dl">
            <dt>이름</dt>
            <dd>{me.name}</dd>
            <dt>역할</dt>
            <dd>
              <Badge tone={me.role === "SUPER_ADMIN" ? "purple" : "blue"}>{ROLE_LABEL[me.role]}</Badge>
            </dd>
            <dt>관리자 ID</dt>
            <dd className="muted mono break-all">{me.id}</dd>
          </dl>
        </div>
      </section>
      <AdminAccounts />{can("ADMIN_MANAGE") ? <AccountControlSection selfId={me.id} /> : null}
    </>
  );
}

/** 보안 설정: 이메일 인증과 세션 정책. */
export function SecurityView({emailOtpEnabled=false}:{manualTransfer?:boolean;emailOtpEnabled?:boolean}={}) {
  return (
    <>
      <PageHeader title="보안 설정" description="관리자 로그인 방식과 접근 제한을 확인합니다." />
      <SettingsTabs />
      <section className="adm-panel"><div className="adm-panel-head"><h2>로그인 및 접근 제한</h2></div><div className="adm-panel-body adm-stack"><dl className="adm-dl"><dt>이메일 인증</dt><dd>{emailOtpEnabled?"사용 가능":"설정되지 않음"}</dd><dt>세션</dt><dd>미사용 30분 또는 로그인 후 12시간</dd></dl><p>등록된 이메일로 인증번호를 받아 로그인합니다. 계정 보안 설정은 승인된 관리 경로에서 변경할 수 있습니다.</p></div></section>
    </>
  );
}

/* ───────── 계정 제어 (SUPER_ADMIN + 제한된 세션) ───────── */

function AccountControlSection({ selfId }: { selfId: string }) {
  const api = useAdminApi();
  const [targetId, setTargetId] = useState("");
  const [action, setAction] = useState<"REVOKE_SESSIONS" | "DEACTIVATE">("REVOKE_SESSIONS");
  const [reason, setReason] = useState<AccountControlReason>("ACCESS_REVIEW");
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const m = useMutation(() => api.accountControl(targetId.trim(), action, reason));
  const id = targetId.trim();
  const idError = id && !UUID_RE.test(id) ? "관리자 ID(UUID) 전체를 입력하세요." : id.toLowerCase() === selfId.toLowerCase() ? "자기 계정은 제어할 수 없습니다." : null;

  return (
    <section className="adm-panel">
      <div className="adm-panel-head">
        <h2>관리자 계정 제어</h2>
        <Badge tone="purple">최고 관리자</Badge>
      </div>
      <div className="adm-panel-body adm-stack" style={{ maxWidth: 560 }}>
        <p className="muted" style={{ margin: 0 }}>
          퇴사·보안 사고 시 다른 관리자의 세션을 모두 종료하거나 계정을 비활성화합니다. 승인된 권한이 있는 세션에서만 실행됩니다. 관리자 ID는 감사 로그에서 확인할 수 있습니다.
        </p>
        <div className="adm-field">
          <label htmlFor="ac-id">대상 관리자 ID</label>
          <input id="ac-id" className="adm-input mono" value={targetId} onChange={(e) => setTargetId(e.target.value)} placeholder="00000000-0000-0000-0000-000000000000" autoComplete="off" />
          {idError && <span className="adm-hint" style={{ color: "var(--adm-red-fg)" }}>{idError}</span>}
        </div>
        <div className="adm-field">
          <label htmlFor="ac-action">작업</label>
          <Select id="ac-action" className="adm-select" value={action} onChange={(e) => setAction(e.target.value as typeof action)}>
            <option value="REVOKE_SESSIONS">모든 세션 종료 (계정 유지)</option>
            <option value="DEACTIVATE">계정 비활성화 (세션 종료 + 로그인 차단)</option>
          </Select>
        </div>
        <div className="adm-field">
          <label htmlFor="ac-reason">사유</label>
          <Select id="ac-reason" className="adm-select" value={reason} onChange={(e) => setReason(e.target.value as AccountControlReason)}>
            {ACCOUNT_CONTROL_REASONS.map((r) => (
              <option key={r} value={r}>
                {textOf(ACCOUNT_REASON, r)}
              </option>
            ))}
          </Select>
        </div>
        {result && <Callout tone="green">{result}</Callout>}
        <div>
          <button
            type="button"
            className="adm-btn adm-btn-danger"
            disabled={!id || !!idError}
            onClick={() => {
              setResult(null);
              m.reset();
              setConfirming(true);
            }}
          >
            실행…
          </button>
        </div>
      </div>
      {confirming && (
        <ConfirmDialog
          title={action === "DEACTIVATE" ? "관리자 계정 비활성화" : "관리자 세션 전체 종료"}
          description={
            <>
              대상 <span className="mono">{id}</span> — {action === "DEACTIVATE" ? "계정을 비활성화하면 이 콘솔에서 다시 활성화할 수 없습니다(개발팀 조치 필요)." : "대상 관리자는 즉시 로그아웃됩니다."} 사유: {textOf(ACCOUNT_REASON, reason)}
            </>
          }
          confirmLabel={action === "DEACTIVATE" ? "비활성화" : "세션 종료"}
          tone="danger"
          confirmPhrase={action === "DEACTIVATE" ? "비활성화" : undefined}
          busy={m.busy}
          error={m.error}
          onClose={() => setConfirming(false)}
          onConfirm={async () => {
            const r = await m.run();
            if (r.ok) {
              setConfirming(false);
              setResult(
                r.value.changed
                  ? `처리했습니다. 종료된 세션 ${r.value.revokedSessions}개, 계정 상태: ${r.value.active ? "활성" : "비활성"}.`
                  : `변경 사항이 없습니다(이미 처리된 상태). 계정 상태: ${r.value.active ? "활성" : "비활성"}.`,
              );
            }
          }}
        />
      )}
    </section>
  );
}
