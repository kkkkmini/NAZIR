"use client";

import Image from "next/image";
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
};

/** Email OTP only; account existence is not disclosed. */
export function LoginForm({emailOtpEnabled=false}:{emailOtpEnabled?:boolean} = {}) {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNextPath(params.get("next"));
  const notice = NOTICE[params.get("reason") ?? ""];
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent,setSent]=useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!emailOtpEnabled || busyRef.current) return;
    if(!sent){await sendCode();return;}
    const otp = code.trim();
    if (!/^\d{6}$/.test(otp)) {
      setError("인증 코드는 숫자 6자리입니다.");
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await adminApi().login({email:email.trim(),emailCode:otp});

      setCode("");
      router.replace(next);
    } catch (err) {

      setCode("");
      if (err instanceof AdminApiError && err.status === 401) setError("인증번호가 올바르지 않거나 만료되었습니다.");
      else if (err instanceof AdminApiError && err.code === "ADMIN_AUTH_UNAVAILABLE") setError("이 환경에서는 관리자 로그인이 비활성화되어 있습니다.");
      else setError(describeError(err));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function sendCode(){
    if(!emailOtpEnabled||busyRef.current)return;
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())){setError("이메일 주소를 확인해 주세요.");return;}
    busyRef.current=true;setBusy(true);setError(null);setSent(false);setCode("");
    try{await adminApi().sendEmailCode({email:email.trim()});setSent(true);}
    catch(err){setError(err instanceof AdminApiError&&err.status===401?"계정 정보를 확인하거나 1분 뒤 다시 시도하세요.":describeError(err));}
    finally{busyRef.current=false;setBusy(false);}
  }
  return (
    <div className="adm-auth">
      <form className="adm-auth-card adm-auth-minimal" onSubmit={submit} noValidate>
        <Image src="/nazir/brand/title-light.webp" alt="나지르" width={140} height={60} priority style={{width:112,height:"auto",filter:"brightness(0)",objectFit:"contain"}} />
        <h1>{sent?"이메일을 확인해 주세요":"관리자 로그인"}</h1>
        <p>{sent?"등록된 이메일이라면 인증번호가 발송됩니다.":"등록된 이메일로 로그인해 주세요."}</p>
        {sent&&<p className="adm-auth-address">{email}</p>}
        {!emailOtpEnabled && <Callout tone="amber">현재 관리자 로그인을 사용할 수 없습니다.</Callout>}
        {notice && <Callout tone={notice.tone}>{notice.text}</Callout>}
        {error && (
          <Callout tone="red" title="로그인하지 못했습니다.">
            {error}
          </Callout>
        )}
        {!sent&&<div className="adm-field">
          <label htmlFor="adm-email">이메일</label>
          <input id="adm-email" className="adm-input" type="email" autoComplete="username" required value={email} disabled={busy} onChange={(e) => {setEmail(e.target.value);setSent(false);setCode("");}} />
        </div>}
        {sent&&<div className="adm-field">
          <label htmlFor="adm-otp">이메일 인증번호</label>
          <input
            id="adm-otp"
            className="adm-input mono"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6}"
            maxLength={6}
            placeholder="000000"
            autoFocus={sent}
            disabled={busy}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
          />
          <span className="adm-hint">등록된 이메일에서 6자리 인증번호를 확인해 주세요. (5분간 유효)</span>
          
        </div>}
        <button className="adm-btn adm-btn-primary" type="submit" disabled={!emailOtpEnabled||busy||!email.trim()||(sent&&code.length!==6)}>
          {busy?"확인 중…":!sent?"인증번호 받기":"로그인"}
        </button>
        {sent&&<div className="adm-auth-links">
          <button className="adm-btn adm-btn-ghost" type="button" disabled={busy} onClick={()=>{setSent(false);setCode("");setError(null);}}>이메일 변경</button>
          <button className="adm-btn adm-btn-ghost" type="button" disabled={busy} onClick={sendCode}>다시 받기</button>
        </div>}
        <p className="adm-auth-note">승인된 관리자만 이용할 수 있습니다.</p>

      </form>
    </div>
  );
}
