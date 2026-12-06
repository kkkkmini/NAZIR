import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { connection } from "next/server";
import { mockControlAppDeps } from "@/server/identity/callback-app-deps";
import { loadMockTransaction } from "@/server/identity/mock-control";
import { MockIdentityForm } from "@/components/identity/mock-identity-form";
import { MOCK_PERSONAS } from "@/server/identity/providers/mock-personas";

export const metadata: Metadata = { title: "Mock 본인인증 (개발용)", robots: { index: false, follow: false } };

/** Mock identity provider screen — local/test only (A-050). 404 everywhere else, and for unknown/used transactions. */
export default function MockIdentityPage(props: PageProps<"/identity/mock">) {
  return (
    <Suspense fallback={<p className="text-neutral-500">불러오는 중…</p>}>
      <MockIdentity searchParams={props.searchParams} />
    </Suspense>
  );
}

async function MockIdentity({ searchParams }: { searchParams: PageProps<"/identity/mock">["searchParams"] }) {
  await connection();
  if (!mockControlAppDeps.enabled()) notFound();
  const { txn } = await searchParams;
  const t = await loadMockTransaction(mockControlAppDeps, txn);
  if (!t) {
    // 이미 처리됐거나 만료된 거래(새로고침·뒤로 가기): 흰 화면 대신 복구 안내.
    return (
      <section className="flex flex-col gap-4" data-mock-identity="used">
        <h1 className="text-2xl font-semibold">이 인증 요청은 이미 처리되었거나 만료되었습니다</h1>
        <p className="text-sm text-neutral-600">인증 결과 화면에서 이어서 진행하거나, 새로 인증해 주세요.</p>
        <div className="flex flex-wrap gap-3">
          <Link href="/booking/verify" className="rounded border px-4 py-2">예매 본인인증 다시 시작</Link>
          <Link href="/orders" className="rounded border px-4 py-2">예매 확인 본인인증 다시 시작</Link>
        </div>
      </section>
    );
  }
  return (
    <section className="flex flex-col gap-6" data-mock-identity>
      <div className="rounded border border-red-400 bg-red-50 p-4 text-red-900" role="note">
        <p className="font-semibold">개발·테스트 전용 Mock 본인인증입니다.</p>
        <p className="text-sm">실제 본인인증이 아니며 운영 환경에서는 열리지 않습니다. 아래 사용자는 모두 가짜 테스트 데이터입니다.</p>
      </div>
      <h1 className="text-2xl font-semibold">Mock 본인인증 ({t.purpose})</h1>
      <MockIdentityForm
        txn={String(txn)}
        options={[
          ...(Object.keys(MOCK_PERSONAS) as (keyof typeof MOCK_PERSONAS)[]).map((id) => ({ value: `success:${id}`, label: `인증 성공 — ${MOCK_PERSONAS[id].name}` })),
          { value: "cancel", label: "사용자 취소" },
          { value: "fail", label: "인증 실패" },
        ]}
      />
    </section>
  );
}
