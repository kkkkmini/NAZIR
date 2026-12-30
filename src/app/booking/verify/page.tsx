import { stagingAutoLoginAllowed } from "@/server/config/staging-auto-login";
import { StagingCustomerLogin } from "@/components/identity/staging-login";
import { CustomerLoading } from "@/components/site/customer-loading";
import {manualTransferDevEnabled} from "@/server/booking/manual-transfer-customer";
import type { Metadata } from "next";
import {connection} from "next/server";
import { Suspense } from "react";
import { RuntimeBookingStepHeader } from "@/components/booking/runtime-booking-step-header";
import { VerifyStart } from "@/components/identity/verify-start";
import { DevNote } from "@/components/site/dev-note";
import { nazir } from "@/content/nazir";
import { getBookingSessions } from "@/server/booking/get-booking-sessions";
import { devPreviewEnabled } from "@/server/dev/dev-preview";
import { getIdentityStartMode } from "@/server/identity/identity-start-mode";

export const metadata: Metadata = { title: "예매 로그인 | 뮤지컬 〈나지르〉 | NAZIR" };

/**
 * A3-2 본인인증 시작 (IA §4.1, User Flow 1.1) — A안 화이트 미니멀.
 * 이 화면은 인증을 판단하지 않는다. 인증 시작·결과 확인·세션 발급은 서버 API(미구현)의 몫이다.
 */
export default function VerifyPage() {
  return (
    <div className="theme-a flex flex-1 flex-col">
      <RuntimeBookingStepHeader current={3} showTitle={nazir.title} tone="light" />
      <main className="flex-1">
        <div className="mx-auto flex max-w-[77.5rem] flex-col gap-5 px-5 py-6 sm:px-8 md:gap-9 md:py-12">
          <Suspense fallback={<div aria-hidden="true" className="h-12"/>}><VerifyHeading/></Suspense>
          <Suspense fallback={<CustomerLoading label="로그인 정보를 불러오는 중"/>}>
            <VerifyLoader />
          </Suspense>
        </div>
      </main>
    </div>
  );
}

async function VerifyLoader() {
  const [mode, sessions] = await Promise.all([getIdentityStartMode(), getBookingSessions()]);
  if (mode === "live" && stagingAutoLoginAllowed(process.env)) return <StagingCustomerLogin purpose="BOOKING" fromVerify />;
  return (
    <div className="flex flex-col gap-6 md:gap-9">
      {mode === "dev-preview" && <DevNote>개발용 미리보기입니다. 실제 본인인증을 하지 않으며 예매 인증 세션도 발급되지 않습니다.</DevNote>}
      {mode === "live" && !manualTransferDevEnabled(process.env) && devPreviewEnabled() && <DevNote>개발·테스트용 Mock 본인인증으로 진행합니다. 실제 휴대전화 본인확인이 아닙니다.</DevNote>}
      <VerifyStart manualTransfer={manualTransferDevEnabled(process.env)} mode={mode} showTitle={nazir.title} sessions={sessions.kind === "not-connected" ? null : sessions.sessions} />
    </div>
  );
}

async function VerifyHeading(){await connection();const manual=manualTransferDevEnabled(process.env);return <div className="flex flex-col gap-1.5"><h1 className="text-[1.375rem] font-bold tracking-[-0.03em] text-char md:text-[1.75rem]">{manual?"카카오 인증":"본인인증"}</h1><p className="text-sm text-char-2">{manual?"예매를 계속하려면 카카오 계정으로 로그인해 주세요. 선택한 좌석은 아직 확보되지 않았습니다.":"고른 좌석을 확보하기 전에 휴대전화 본인인증을 진행합니다. 고른 좌석은 아직 확보되지 않았습니다."}</p></div>;}
