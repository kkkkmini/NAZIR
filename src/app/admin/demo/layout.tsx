import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { adminDemoEnabled } from "@/components/admin/demo/gate";

export const metadata: Metadata = {
  title: { default: "[데모] NAZIR 운영 콘솔", template: "%s · NAZIR 운영 콘솔" },
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
};

const gateEnv = () => ({ VERCEL_ENV: process.env.VERCEL_ENV, NAZIR_ADMIN_DEMO: process.env.NAZIR_ADMIN_DEMO, NAZIR_RUNTIME_ENV: process.env.NAZIR_RUNTIME_ENV });

/** 2차 확인(요청 시점): 빌드 뒤 환경이 바뀐 배포(예: 프리뷰 빌드를 운영으로 승격)에서도 데모를 열지 않는다. */
async function RuntimeGate({ children }: { children: React.ReactNode }) {
  await connection();
  if (!adminDemoEnabled(gateEnv())) notFound();
  // 게이트 통과 뒤에만 데모 콘솔 모듈을 불러온다 → 닫힌 환경의 응답은 데모 클라이언트 코드를 참조·미리 받지 않는다.
  const { DemoConsole } = await import("@/components/admin/demo/demo-console");
  return <DemoConsole>{children}</DemoConsole>;
}

/**
 * 사용자 검수용 데모(합성 데이터). 게이트 규칙은 demo/gate.ts — 운영(VERCEL_ENV=production)과 미지정 환경에서는 열리지 않는다.
 * 1차 확인(빌드 시점): 게이트가 닫힌 빌드는 이 경로 전체를 404로 미리 렌더링한다(데모 콘솔을 렌더링·참조하지 않음).
 * 실제 관리자 API·인증 가드와 분리된 경로이며, 실서버 콘솔(/admin/(console))의 인증 흐름을 바꾸지 않는다.
 */
export default function DemoLayout({ children }: { children: React.ReactNode }) {
  if (!adminDemoEnabled(gateEnv())) notFound();
  return (
    <Suspense fallback={<div className="adm-boot">데모 콘솔을 준비하는 중…</div>}>
      <RuntimeGate>{children}</RuntimeGate>
    </Suspense>
  );
}
