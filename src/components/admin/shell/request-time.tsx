import { connection } from "next/server";
import { Suspense } from "react";

/**
 * 요청 시점 표시(데이터 없음). 관리자 화면 HTML이 정적 셸로 공유 캐시(s-maxage)에 남지 않도록 응답을
 * 요청 시점 렌더링으로 만든다 → Next가 `Cache-Control: private, no-cache, no-store`를 붙인다.
 * /admin 루트가 아니라 실서버 콘솔·로그인 레이아웃에 둔다: 루트에 두면 닫힌 데모 경로의 404가
 * 요청 시점 셸(200 응답 + 404 본문)로 바뀌기 때문이다.
 */
async function Marker() {
  await connection();
  return null;
}

export function RequestTime() {
  return (
    <Suspense fallback={null}>
      <Marker />
    </Suspense>
  );
}
