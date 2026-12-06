"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { AdminApiError } from "../api/client";
import { adminApi } from "../api/endpoints";
import { describeError } from "../model/errors";
import { safeNextPath } from "../model/format";
import { Callout } from "../ui/primitives";

const NOTICE: Record<string, { tone: "amber" | "blue" | "green"; text: string }> = {
  expired: { tone: "amber", text: "세션이 만료되었습니다. 다시 로그인해 주세요." },
  "signed-out": { tone: "blue", text: "로그아웃되었습니다." },
  "mfa-enrolled": { tone: "green", text: "MFA 등록이 완료되어 모든 세션이 종료되었습니다. 새 인증 코드로 다시 로그인하세요." },
};

/**
 * 관리자 로그인 (POST /admin/auth/login {email, password, mfaCode?}).
 * 서버는 실패 사유를 구분하지 않고 401을 돌려준다(계정 존재 여부 비노출) — 화면도 구분하지 않는다.
 * MFA 등록 계정은 같은 요청에 6자리 코드가 필요하고, 미등록 계정(로컬 개발 전용)은 코드를 보내면 거부된다.
 */
export function LoginForm({emailOtpEnabled=false}:{emailOtpEnabled?:boolean} = {}) {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNextPath(params.get("next"));
  const notice = NOTICE[params.get("reason") ?? ""];
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [emailMode,setEmailMode]=useState(false);
  const [sent,setSent]=useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busyRef.current) return;
    const mfa = code.trim();
    if (mfa && !/^\d{6}$/.test(mfa)) {
      setError("인증 코드는 숫자 6자리입니다.");
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await adminApi().login({ email: email.trim(), password, ...(emailMode ? {emailCode:mfa} : mfa ? { mfaCode: mfa } : {}) });
      setPassword("");
      setCode("");
      router.replace(next);
    } catch (err) {
      setPassword("");
      setCode("");
      if (err instanceof AdminApiError && err.status === 401) setError("이메일, 비밀번호 또는 인증 코드가 올바르지 않습니다.");
      else if (err instanceof AdminApiError && err.code === "ADMIN_AUTH_UNAVAILABLE") setError("이 환경에서는 관리자 로그인이 비활성화되어 있습니다.");
      else setError(describeError(err));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function sendCode(){
    if(busyRef.current||!email||!password)return;
    busyRef.current=true;setBusy(true);setError(null);setSent(false);setCode("");
    try{await adminApi().sendEmailCode({email:email.trim(),password});setSent(true);}
    catch(err){setError(err instanceof AdminApiError&&err.status===401?"계정 정보를 확인하거나 1분 뒤 다시 시도하세요.":describeError(err));}
    finally{busyRef.current=false;setBusy(false);}
  }
  return (
    <div className="adm-auth">
      <form className="adm-auth-card" onSubmit={submit} noValidate>
        <span className="adm-brand-mark" aria-hidden="true">
          N
        </span>
        <h1>NAZIR 운영 콘솔</h1>
        <p>기획팀 관리자 전용입니다. 개인 계정으로 로그인하세요.</p>
        {notice && <Callout tone={notice.tone}>{notice.text}</Callout>}
        {error && (
          <Callout tone="red" title="로그인하지 못했습니다.">
            {error}
          </Callout>
        )}
        <div className="adm-field">
          <label htmlFor="adm-email">이메일</label>
          <input id="adm-email" className="adm-input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="adm-field">
          <label htmlFor="adm-password">비밀번호</label>
          <input id="adm-password" className="adm-input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <div className="adm-field">
          <label htmlFor="adm-otp">{emailMode?"이메일 인증번호":"인증 코드 (MFA)"}</label>
          <input
            id="adm-otp"
            className="adm-input mono"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6}"
            maxLength={6}
            placeholder="000000"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
          />
          <span className="adm-hint">{emailMode?"등록된 수신 이메일에서 6자리 코드를 확인하세요 (5분 유효).":"인증 앱의 6자리 코드. MFA를 아직 등록하지 않은 로컬 개발 계정만 비워 둡니다."}</span>
          {emailMode&&<button className="adm-btn" type="button" disabled={busy||!email||!password} onClick={sendCode}>인증번호 발송</button>}
          {sent&&emailMode&&<Callout tone="green">인증번호를 발송했습니다. 메일함을 확인하세요.</Callout>}
          {emailOtpEnabled&&<button className="adm-btn" type="button" disabled={busy} onClick={()=>{setEmailMode(!emailMode);setCode("");setSent(false);setError(null);}}>{emailMode?"인증 앱으로 로그인":"이메일 인증번호로 로그인 (테스트)"}</button>}
        </div>
        <button className="adm-btn adm-btn-primary" type="submit" disabled={busy || !email || !password || (emailMode&&(!sent||code.length!==6))}>
          {busy ? "확인 중…" : "로그인"}
        </button>
      </form>
    </div>
  );
}
