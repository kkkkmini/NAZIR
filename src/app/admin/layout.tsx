import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import "./admin.css";

/**
 * 관리자 콘솔 루트. 고객 사이트 레이아웃·전역 CSS는 건드리지 않고, 이 범위(.adm)에서만 관리자 디자인을 적용한다.
 * 검색엔진 수집 금지(IA U5): robots 메타. 데이터 응답 캐시 금지는 관리자 API의 `Cache-Control: no-store`가 보장한다.
 */
export const metadata: Metadata = {
  title: { default: "NAZIR 운영 콘솔", template: "%s · NAZIR 운영 콘솔" },
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  referrer: "no-referrer",
};

/**
 * 요청 시점 표시(데이터 없음). 관리자 화면 HTML이 정적 셸로 공유 캐시(s-maxage)에 남지 않도록 /admin 응답을
 * 요청 시점 렌더링으로 만든다 → Next가 `Cache-Control: private, no-cache, no-store`를 붙인다.
 * 공통 영역(next.config headers)을 건드리지 않고 관리자 범위 안에서 처리한다.
 */
async function RequestTime() {
  await connection();
  return null;
}

export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return (
    <div className="adm">
      {children}
      <Suspense fallback={null}>
        <RequestTime />
      </Suspense>
    </div>
  );
}
