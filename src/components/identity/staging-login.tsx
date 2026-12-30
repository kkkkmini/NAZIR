"use client";
import { useEffect, useRef, useState } from "react";
import type { ApiIdentityPurpose } from "@/server/api-contract/identity";
import { claimVerification, getIdentitySession, startVerification } from "./identity-api";
import { useSelectedSessionId } from "@/components/booking/selected-session";
import { readWish } from "@/components/booking/wish-seats";
import Link from "next/link";

async function signIn(purpose: ApiIdentityPurpose) {
  const result = await startVerification(purpose, true);
  const callback = new URL(result.launch.url);
  // Never visit a real OAuth provider from the automatic path, even with bad configuration.
  if (callback.origin !== window.location.origin ||
      callback.pathname !== "/api/v1/identity-verifications/callback/kakao" ||
      callback.searchParams.get("code") !== "synthetic-staging") throw new Error("테스트 인증 설정을 확인해 주세요.");
  const returned = await fetch(callback, { credentials: "same-origin", cache: "no-store" });
  if (!returned.ok) throw new Error("테스트 인증을 완료하지 못했습니다.");
  const claim = await claimVerification(result.verificationId);
  if (claim.purpose !== purpose) throw new Error("테스트 인증 목적이 일치하지 않습니다.");
  const session = await getIdentitySession();
  if (!session || session.purpose !== purpose) throw new Error("테스트 로그인 세션을 확인하지 못했습니다.");
}

export function StagingCustomerLogin({ purpose, fromVerify = false }: { purpose: ApiIdentityPurpose; fromVerify?: boolean }) {
  const selected = useSelectedSessionId();
  const [attempt, setAttempt] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef<Promise<void> | null>(null);
  useEffect(() => {
    if (fromVerify && !selected) return;
    let active = true;
    const request = inFlight.current ?? signIn(purpose);
    inFlight.current = request;
    request.then(() => {
      if (!active) return;
      if (fromVerify && selected) {
        const path = readWish(selected)?.seats.length ? "/booking/transfer" : "/booking/seats";
        window.location.replace(path + "?session=" + encodeURIComponent(selected));
      } else window.location.reload();
    }, err => {
      if (active) {
        inFlight.current = null;
        setError(err instanceof Error ? err.message : "테스트 로그인에 실패했습니다.");
      }
    });
    return () => { active = false; };
  }, [attempt, purpose, fromVerify, selected]);
  if (fromVerify && selected === null) return <Link href="/booking">회차 먼저 선택하기</Link>;
  return <section className="mx-auto grid min-h-40 max-w-md place-content-center gap-3 text-center" aria-live="polite">
    <p className="text-sm text-char-2">{error ?? "테스트 계정으로 자동 로그인 중…"}</p>
    {error && <button type="button" className="min-h-12 rounded-md bg-btn px-4 text-sm font-semibold text-white" onClick={() => { setError(null); setAttempt(n => n + 1); }}>다시 시도</button>}
  </section>;
}
