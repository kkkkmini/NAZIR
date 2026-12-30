"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { adminClient } from "../api/client";
import { safeNextPath } from "../model/format";
import { describeError } from "../model/errors";

export function StagingAdminLogin() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNextPath(params.get("next"));
  const signedOut = params.get("reason") === "signed-out";
  const [attempt, setAttempt] = useState(signedOut ? 0 : 1);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef<Promise<unknown> | null>(null);
  useEffect(() => {
    if (!attempt) return;
    let active = true;
    const request = inFlight.current ?? adminClient().request("/admin/auth/staging-login", { method: "POST", body: {}, skipSessionCheck: true });
    inFlight.current = request;
    request.then(
      () => { if (active) router.replace(next); },
      err => { if (active) { inFlight.current = null; setError(describeError(err)); } },
    );
    return () => { active = false; };
  }, [attempt, next, router]);
  return <div className="adm-auth"><div className="adm-auth-card adm-auth-minimal">
    <div className="adm-wordmark">NAZIR</div>
    <h1>테스트 관리자</h1>
    <p>{error ?? (attempt ? "테스트 계정으로 로그인 중…" : "로그아웃되었습니다.")}</p>
    {(!attempt || error) && <button className="adm-btn adm-btn-primary" type="button" onClick={() => { setError(null); setAttempt(n => n + 1); }}>테스트 로그인</button>}
  </div></div>;
}
