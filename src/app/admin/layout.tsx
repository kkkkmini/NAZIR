import type { Metadata } from "next";
import "./admin.css";

/**
 * 관리자 콘솔 루트. 고객 사이트 레이아웃·전역 CSS는 건드리지 않고, 이 범위(.adm)에서만 관리자 디자인을 적용한다.
 * 검색엔진 수집 금지(IA U5): robots 메타. 데이터 응답 캐시 금지는 관리자 API의 `Cache-Control: no-store`가 보장한다.
 * HTML 캐시 금지(요청 시점 렌더링)는 하위 레이아웃의 RequestTime이 맡는다 — (console)·login·demo(RuntimeGate).
 */
export const metadata: Metadata = {
  title: { default: "NAZIR 운영 콘솔", template: "%s · NAZIR 운영 콘솔" },
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  referrer: "no-referrer",
};

export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return <div className="adm">{children}</div>;
}
