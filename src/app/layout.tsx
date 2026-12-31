import { Suspense } from "react";
import { stagingQaAllowed } from "@/server/config/manual-transfer-preview";
import { Counter, CountProvider } from "@/components/site/kpi";
import type { Metadata } from "next";
import "pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css";
import "./globals.css";

/*
 * 서체: 고객 화면은 Pretendard(동적 서브셋, 필요한 글자만 내려받음) 하나만 쓴다.
 * 2026-12-04 정리: 쓰이지 않던 Noto Sans KR·Noto Serif KR·Cormorant·Black Han Sans·Anton(작품명 A/B 시안) 제거 — 첫 로드 서체 요청·preload 감소.
 */
export const metadata: Metadata = {
  metadataBase: new URL("https://nazirticket.com"),
  ...(process.env.VERCEL_ENV !== "production" ? { robots: { index: false, follow: false } } : {}),
  title: "뮤지컬 〈나지르〉 | NAZIR",
  description: "뮤지컬 〈나지르〉 공연 소개와 예매 안내",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  const enabled=stagingQaAllowed(process.env);
  return (
    <html lang="ko" className="h-full antialiased">
      <body className="min-h-full flex flex-col">
        <CountProvider value={enabled}>{enabled && <Suspense fallback={null}><Counter enabled={enabled}/></Suspense>}{children}</CountProvider>
      </body>
    </html>
  );
}
