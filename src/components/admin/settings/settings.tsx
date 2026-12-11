"use client";

import { Select } from "../ui/select";
import { useAdminApi } from "../api/context";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { adminClient } from "../api/client";
import { ACCOUNT_CONTROL_REASONS, type AccountControlReason } from "../api/endpoints";
import type { MfaBegin } from "../api/types";
import { describeError } from "../model/errors";
import { formatDateTime, UUID_RE } from "../model/format";
import { ACCOUNT_REASON, textOf } from "../model/labels";
import { MFA_SESSION_FEATURES, ROLE_LABEL } from "../model/permissions";
import { loginHref, useAdminSession } from "../shell/session";
import { useMutation } from "../ui/hooks";
import { Badge, Callout, ConfirmDialog, PageHeader } from "../ui/primitives";
import { AdminAccounts, SettingsTabs } from "./ops-settings";

/**
 * 관리자 설정: 내 계정, MFA 등록·교체, (최고 관리자) 계정 제어.
 * 관리자 계정 목록·생성·역할 변경 API는 없다(BE-06·07) — 화면에 버튼을 두지 않는다.
 */
export function SettingsView({manualTransfer=false}:{manualTransfer?:boolean}={}) {
  const { me, can } = useAdminSession();
  return (
    <>
      <PageHeader title="설정" />
      {!manualTransfer&&<SettingsTabs />}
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
      {manualTransfer?<section className="adm-panel adm-settings-clean"><div className="adm-panel-head"><h2>운영 설정</h2></div><div className="adm-panel-body"><a href="/admin/settings/security"><span><b>로그인 및 보안</b><small>이메일 인증 및 세션 설정</small></span><span aria-hidden="true">›</span></a><a href="/admin/audit"><span><b>작업 기록</b><small>예매, 입금, 환불 등의 처리 이력</small></span><span aria-hidden="true">›</span></a><a href="/admin/system"><span><b>서비스 상태</b><small>시스템 및 기술 진단</small></span><span aria-hidden="true">›</span></a><a href="/admin/sheets"><span><b>Google Sheets 연동</b><small>연동 상태 확인</small></span><span aria-hidden="true">›</span></a><p className="muted">승인된 관리자만 접근할 수 있으며 계정 및 권한 변경은 별도 관리 경로에서 처리합니다.</p></div></section>:<><AdminAccounts />{can("ADMIN_MANAGE") ? <AccountControlSection selfId={me.id} /> : null}</>}
    </>
  );
}

/** 보안 설정: MFA 등록·교체(기존 서버 흐름 그대로). */
export function SecurityView({manualTransfer=false,emailOtpEnabled=false}:{manualTransfer?:boolean;emailOtpEnabled?:boolean}={}) {
  return (
    <>
      <PageHeader title="보안 설정" description={manualTransfer?"현재 관리자 로그인 방식과 접근 제한을 확인합니다.":"2단계 인증(MFA)을 등록하거나 교체합니다."} />
      <SettingsTabs />
      {manualTransfer?<section className="adm-panel"><div className="adm-panel-head"><h2>로그인 및 접근 제한</h2></div><div className="adm-panel-body adm-stack"><dl className="adm-dl"><dt>이메일 인증</dt><dd>{emailOtpEnabled?"테스트 로그인 사용 가능":"설정되지 않음"}</dd><dt>운영 환경</dt><dd>격리 테스트</dd><dt>세션</dt><dd>미사용 30분 또는 로그인 후 12시간</dd></dl><p>이메일 인증은 테스트용 접근 경로이며 운영 보안 정책을 대체하지 않습니다. 계정 보안 설정 변경은 별도 승인된 관리 경로에서 처리합니다.</p></div></section>:<MfaSection />}
    </>
  );
}

/* ───────── MFA 등록·교체 ───────── */

type MfaStep = { step: "idle" } | { step: "enrolling"; begin: MfaBegin };

function otpauthUri(name: string, secret: string): string {
  const label = encodeURIComponent(`NAZIR 운영:${name}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent("NAZIR 운영")}&algorithm=SHA1&digits=6&period=30`;
}

function MfaSection() {
  const api = useAdminApi();
  const { me } = useAdminSession();
  const router = useRouter();
  const [state, setState] = useState<MfaStep>({ step: "idle" });
  const [password, setPassword] = useState("");
  const [newCode, setNewCode] = useState("");
  const [currentCode, setCurrentCode] = useState("");
  const [now, setNow] = useState(() => Date.now());

  const begin = useMutation((pw: string) => api.mfaBegin(pw));
  const finish = useMutation((input: { password: string; challenge: string; newCode: string; currentCode?: string }) => api.mfaFinish(input));

  // 비밀값은 컴포넌트 상태(메모리)에만 둔다. 화면을 떠나거나 만료되면 지운다.
  useEffect(() => {
    if (state.step !== "enrolling") return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [state.step]);
  const expired = state.step === "enrolling" && now >= new Date(state.begin.expiresAt).getTime();

  function reset() {
    setState({ step: "idle" });
    setPassword("");
    setNewCode("");
    setCurrentCode("");
    begin.reset();
    finish.reset();
  }

  async function onBegin(e: FormEvent) {
    e.preventDefault();
    if (!password) return;
    const r = await begin.run(password);
    setPassword("");
    if (r.ok) {
      setNow(Date.now());
      setState({ step: "enrolling", begin: r.value });
    }
  }

  async function onFinish(e: FormEvent) {
    e.preventDefault();
    if (state.step !== "enrolling" || expired) return;
    if (!/^\d{6}$/.test(newCode) || (state.begin.requiresCurrentCode && !/^\d{6}$/.test(currentCode)) || !password) return;
    const r = await finish.run({
      password,
      challenge: state.begin.challenge,
      newCode,
      ...(state.begin.requiresCurrentCode ? { currentCode } : {}),
    });
    setPassword("");
    setNewCode("");
    setCurrentCode("");
    if (r.ok) {
      // 서버가 모든 세션을 폐기하고 쿠키를 지웠다 → 새 코드로 다시 로그인.
      setState({ step: "idle" });
      adminClient().resetCsrf();
      router.replace(loginHref("", "mfa-enrolled"));
    }
  }

  return (
    <section className="adm-panel">
      <div className="adm-panel-head">
        <h2>MFA(일회용 인증 코드)</h2>
      </div>
      <div className="adm-panel-body adm-stack">
        <p className="muted" style={{ margin: 0 }}>
          인증 앱(Google Authenticator 등)에 등록한 6자리 코드로 로그인합니다. MFA로 로그인한 세션에서만 {MFA_SESSION_FEATURES.join(", ")}을(를) 사용할 수 있습니다. 등록·교체를 마치면 모든 세션이 종료되어 다시 로그인해야 합니다.
        </p>
        {state.step === "idle" ? (
          <form className="adm-stack" onSubmit={onBegin} style={{ maxWidth: 360 }}>
            <div className="adm-field">
              <label htmlFor="mfa-pw">현재 비밀번호</label>
              <input id="mfa-pw" className="adm-input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </div>
            {begin.error != null && <Callout tone="red">{describeError(begin.error)}</Callout>}
            <div>
              <button type="submit" className="adm-btn adm-btn-primary" disabled={begin.busy || !password}>
                {begin.busy ? "확인 중…" : "MFA 등록·교체 시작"}
              </button>
            </div>
          </form>
        ) : (
          <form className="adm-stack" onSubmit={onFinish} style={{ maxWidth: 520 }} autoComplete="off">
            <Callout tone="amber" title="아래 비밀값은 지금 한 번만 표시됩니다.">
              화면 캡처·메신저 전송·메모 저장을 하지 마세요. 인증 앱에 직접 입력한 뒤 앱에 표시되는 6자리 코드를 입력하세요. 유효 시간: {formatDateTime(state.begin.expiresAt, true)}까지
            </Callout>
            {expired ? (
              <Callout tone="red">등록 시간이 지났습니다. 처음부터 다시 시작하세요.</Callout>
            ) : (
              <>
                <div className="adm-field">
                  <label>설정 키 (인증 앱의 “키 직접 입력”, 시간 기반)</label>
                  <div className="adm-secret mono" aria-label="MFA 설정 키">
                    {state.begin.secret.replace(/(.{4})/g, "$1 ").trim()}
                  </div>
                </div>
                <details>
                  <summary className="muted" style={{ cursor: "pointer", fontSize: 12.5 }}>
                    otpauth URI 보기(인증 앱이 URI 입력을 지원하는 경우)
                  </summary>
                  <div className="adm-secret mono" style={{ marginTop: 6, wordBreak: "break-all" }}>
                    {otpauthUri(me.name, state.begin.secret)}
                  </div>
                </details>
              </>
            )}
            {state.begin.requiresCurrentCode && (
              <div className="adm-field">
                <label htmlFor="mfa-cur">현재 인증 앱의 코드 (기존 MFA)</label>
                <input id="mfa-cur" className="adm-input mono" inputMode="numeric" maxLength={6} pattern="\d{6}" value={currentCode} onChange={(e) => setCurrentCode(e.target.value.replace(/\D/g, ""))} required />
              </div>
            )}
            <div className="adm-field">
              <label htmlFor="mfa-new">새로 등록한 앱의 6자리 코드</label>
              <input id="mfa-new" className="adm-input mono" inputMode="numeric" maxLength={6} pattern="\d{6}" value={newCode} onChange={(e) => setNewCode(e.target.value.replace(/\D/g, ""))} required />
            </div>
            <div className="adm-field">
              <label htmlFor="mfa-pw2">현재 비밀번호 (다시 입력)</label>
              <input id="mfa-pw2" className="adm-input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </div>
            {finish.error != null && <Callout tone="red">{describeError(finish.error)} 코드가 맞지 않으면 앱의 다음 코드로 다시 시도하세요.</Callout>}
            <div className="adm-row">
              <button type="submit" className="adm-btn adm-btn-primary" disabled={finish.busy || expired}>
                {finish.busy ? "확인 중…" : "등록 완료"}
              </button>
              <button type="button" className="adm-btn" onClick={reset} disabled={finish.busy}>
                취소
              </button>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}

/* ───────── 계정 제어 (SUPER_ADMIN + MFA 세션) ───────── */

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
          퇴사·보안 사고 시 다른 관리자의 세션을 모두 종료하거나 계정을 비활성화합니다. MFA로 로그인한 세션에서만 실행됩니다. 관리자 ID는 감사 로그에서 확인할 수 있습니다.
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
