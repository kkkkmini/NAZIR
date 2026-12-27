"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { AdminApiError } from "../api/client";
import { adminApi } from "../api/endpoints";
import { describeError } from "../model/errors";
import { safeNextPath } from "../model/format";
import { Callout } from "../ui/primitives";

const NOTICE: Record<string, { tone: "amber" | "blue" | "green"; text: string }> = {
  expired: { tone: "amber", text: "세션이 만료되었습니다. 이메일 인증번호로 다시 로그인해 주세요." },
  "signed-out": { tone: "blue", text: "로그아웃되었습니다." },
  "mfa-enrolled": { tone: "green", text: "MFA 등록이 완료되어 모든 세션이 종료되었습니다. 새 인증 코드로 다시 로그인하세요." },
};

/**
 * 관리자 로그인 (POST /admin/auth/login {email, password, mfaCode?}).
 * 서버는 실패 사유를 구분하지 않고 401을 돌려준다(계정 존재 여부 비노출) — 화면도 구분하지 않는다.
 * MFA 등록 계정은 같은 요청에 6자리 코드가 필요하고, 미등록 계정(로컬 개발 전용)은 코드를 보내면 거부된다.
 */
export function LoginForm({emailOtpEnabled=false,manualTransfer=false,refundDestinationAccess=false}:{
  emailOtpEnabled?:boolean;manualTransfer?:boolean;refundDestinationAccess?:boolean;
} = {}) {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNextPath(params.get("next"));
  const notice = NOTICE[params.get("reason") ?? ""];
  const [email, setEmail] = useState("");
  const [remember,setRemember]=useState(false);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [emailMode,setEmailMode]=useState(emailOtpEnabled);
  const [sent,setSent]=useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busyRef.current) return;
    if(emailMode&&!sent){await sendCode();return;}
    const mfa = code.trim();
    if ((emailMode||mfa) && !/^\d{6}$/.test(mfa)) {
      setError("인증 코드는 숫자 6자리입니다.");
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await adminApi().login(emailMode?{email:email.trim(),emailCode:mfa,remember}:{email:email.trim(),password,...(mfa?{mfaCode:mfa}:{})});
      setPassword("");
      setCode("");
      router.replace(next);
    } catch (err) {
      setPassword("");
      setCode("");
      if (err instanceof AdminApiError && err.status === 401) setError(emailMode?"인증번호가 올바르지 않거나 만료되었습니다.":"이메일, 비밀번호 또는 인증 코드가 올바르지 않습니다.");
      else if (err instanceof AdminApiError && err.code === "ADMIN_AUTH_UNAVAILABLE") setError("이 환경에서는 관리자 로그인이 비활성화되어 있습니다.");
      else setError(describeError(err));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function sendCode(){
    if(busyRef.current)return;
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())){setError("이메일 주소를 확인해 주세요.");return;}
    busyRef.current=true;setBusy(true);setError(null);setSent(false);setCode("");
    try{await adminApi().sendEmailCode({email:email.trim()});setSent(true);}
    catch(err){setError(err instanceof AdminApiError&&err.status===401?"계정 정보를 확인하거나 1분 뒤 다시 시도하세요.":describeError(err));}
    finally{busyRef.current=false;setBusy(false);}
  }
  return (
    <div className="adm-auth">
      <form className="adm-auth-card adm-auth-minimal" onSubmit={submit} noValidate>
        <div className="adm-wordmark">NAZIR</div>
        <h1>{emailMode&&sent?"이메일을 확인해 주세요":"관리자 로그인"}</h1>
        <p>{emailMode?(sent?"등록된 이메일이라면 인증번호가 발송됩니다.":"등록된 이메일로 로그인해 주세요."):"기획팀 관리자 전용입니다. 개인 계정으로 로그인하세요."}</p>
        {emailMode&&sent&&<p className="adm-auth-address">{email}</p>}
        {notice && <Callout tone={notice.tone}>{notice.text}</Callout>}
        {error && (
          <Callout tone="red" title="로그인하지 못했습니다.">
            {error}
          </Callout>
        )}
        {!(emailMode&&sent)&&<div className="adm-field">
          <label htmlFor="adm-email">이메일</label>
          <input id="adm-email" className="adm-input" type="email" autoComplete="username" required value={email} readOnly={emailMode&&sent} disabled={busy} onChange={(e) => {setEmail(e.target.value);setSent(false);setCode("");}} />
        </div>}
        {!emailMode&&<div className="adm-field">
          <label htmlFor="adm-password">비밀번호</label>
          <input id="adm-password" className="adm-input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>}
        {(!emailMode||sent)&&<div className="adm-field">
          <label htmlFor="adm-otp">{emailMode?"이메일 인증번호":"인증 코드 (MFA)"}</label>
          <input
            id="adm-otp"
            className="adm-input mono"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6}"
            maxLength={6}
            placeholder="000000"
            autoFocus={emailMode&&sent}
            disabled={busy}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
          />
          <span className="adm-hint">{emailMode?"등록된 수신 이메일에서 6자리 코드를 확인하세요 (5분 유효).":"인증 앱에 표시된 6자리 코드를 입력해 주세요."}</span>
          
        </div>}
        {emailMode&&<label style={{display:"flex",gap:10,alignItems:"flex-start",textAlign:"left",cursor:"pointer"}}>
          <input type="checkbox" checked={remember} disabled={busy} onChange={e=>setRemember(e.target.checked)} style={{width:18,height:18,marginTop:3,accentColor:"var(--adm-fg)"}}/>
          <span><strong>이 기기에서 로그인 유지</strong><span className="adm-hint" style={{display:"block"}}>개인 기기에서 최대 30일간 유지됩니다.</span></span>
        </label>}
        <button className="adm-btn adm-btn-primary" type="submit" disabled={busy||!email.trim()||(emailMode?sent&&code.length!==6:!password)}>
          {busy?"확인 중…":emailMode&&!sent?"인증번호 받기":"로그인"}
        </button>
        {emailMode&&sent&&<div className="adm-auth-links">
          <button className="adm-btn adm-btn-ghost" type="button" disabled={busy} onClick={()=>{setSent(false);setCode("");setError(null);}}>이메일 변경</button>
          <button className="adm-btn adm-btn-ghost" type="button" disabled={busy} onClick={sendCode}>다시 받기</button>
        </div>}
        <p className="adm-auth-note">승인된 관리자만 이용할 수 있습니다.</p>
        {emailOtpEnabled&&(!manualTransfer||refundDestinationAccess)&&<button className="adm-btn" type="button" disabled={busy} onClick={()=>{setEmailMode(!emailMode);setEmail("");setPassword("");setCode("");setSent(false);setError(null);}}>{emailMode?"인증 앱으로 로그인":"이메일로 로그인"}</button>}
      </form>
    </div>
  );
}
