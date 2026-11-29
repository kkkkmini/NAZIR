import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { BookingStepHeader } from "@/components/booking/booking-step-header";
import { OrderResult } from "@/components/order/order-result";
import { DevNote } from "@/components/site/dev-note";
import { nazir } from "@/content/nazir";
import { connection } from "next/server";
import { catalogSource } from "@/server/catalog/catalog-source";
import { getLiveCheckout } from "@/server/payments/live-checkout-app";
import { ORDER_STATUS_UI } from "@/components/order/order-status";
import { getOrderView } from "@/server/seats/get-seat-map";

export const metadata: Metadata = { title: "결제 결과 | 뮤지컬 〈나지르〉 | NAZIR" };

/**
 * A3-5 결제 결과 (IA §4.1·4.2, User Flow 0.2·AF-10~AF-13b, API §4.7·4.8).
 * 결제창 복귀 후 서버가 처리한 주문 상태를 조회해 표시만 한다. 결제 성공 여부를 화면이 판단하지 않는다.
 * - DB 출처: 이 브라우저의 BOOKING 세션이 소유한 주문의 서버 상태만 표시한다. 결제창 복귀(`?return=success|fail`)는
 *   결제 결과가 아니다 — 서버 확인(승인)은 다음 단위(Unit 5)이므로, 주문이 아직 PENDING이면 중립적인 "확인 중" 안내만 한다.
 * - local/test: [DEV] 개발용 주문 상태.
 */
export default function PaymentResultPage(props: PageProps<"/booking/orders/[orderId]/result">) {
  return (
    <div className="theme-a flex flex-1 flex-col">
      <BookingStepHeader current={4} showTitle={nazir.title} tone="light" />
      <main className="flex-1">
        <div className="mx-auto flex w-full max-w-[45rem] flex-col gap-5 px-5 py-6 pb-12 sm:px-8 md:gap-9 md:py-12">
          <h1 className="text-[1.375rem] font-bold tracking-[-0.03em] text-char md:text-[1.75rem]">결제 결과</h1>
          <Suspense fallback={<div className="h-80 animate-pulse bg-wash motion-reduce:animate-none" />}>
            <ResultLoader params={props.params} searchParams={props.searchParams} />
          </Suspense>
        </div>
      </main>
    </div>
  );
}

async function ResultLoader({
  params,
  searchParams,
}: {
  params: PageProps<"/booking/orders/[orderId]/result">["params"];
  searchParams: PageProps<"/booking/orders/[orderId]/result">["searchParams"];
}) {
  const { orderId } = await params;
  const { return: ret } = await searchParams;
  await connection();
  if (catalogSource().kind === "db") return <LiveResult orderId={orderId} returned={ret === "success" || ret === "fail" ? ret : null} />;
  const result = await getOrderView(orderId);

  if (result.kind !== "dev-order") {
    return (
      <section className="flex flex-col items-start gap-2.5 border-y border-rule py-12 md:py-16">
        <h2 className="text-xl font-bold text-char">{result.kind === "not-ready" ? "결제 결과를 확인할 수 없습니다" : "주문 정보를 찾을 수 없습니다"}</h2>
        <p className="text-[0.9375rem] text-char-2">
          {result.kind === "not-ready" ? "결제 기능을 준비하고 있습니다. 준비가 끝나면 이곳에서 결제 결과를 확인할 수 있습니다." : "주문 정보가 없거나 이미 정리되었습니다."}
        </p>
        <Link href="/booking" className="text-sm font-medium text-char underline underline-offset-4">
          회차 선택으로 돌아가기
        </Link>
      </section>
    );
  }
  return (
    <div className="flex flex-col gap-6 md:gap-9">
      <DevNote>결제 결과 시뮬레이션입니다. 실제 결제·예매가 아니며 결제 금액이 청구되지 않습니다. 좌석·가격은 임시 값입니다.</DevNote>
      <OrderResult key={result.orderId} order={result} showTitle={`뮤지컬 ${nazir.title}`} dev />
    </div>
  );
}

async function LiveResult({ orderId, returned }: { orderId: string; returned: "success" | "fail" | null }) {
  const r = await getLiveCheckout(orderId);
  if (r.kind !== "live") {
    return (
      <section className="flex flex-col items-start gap-2.5 border-y border-rule py-12 md:py-16">
        <h2 className="text-xl font-bold text-char">{r.kind === "session-required" ? "예매 본인인증이 필요합니다" : "주문 정보를 찾을 수 없습니다"}</h2>
        <p className="text-[0.9375rem] text-char-2">결제 결과는 본인인증을 마친 같은 브라우저에서 확인할 수 있습니다.</p>
        <Link href="/booking" className="text-sm font-medium text-char underline underline-offset-4">
          회차 선택으로 돌아가기
        </Link>
      </section>
    );
  }
  const o = r.order;
  // PENDING after a window redirect: the server has not confirmed anything yet — never success, never a verdict.
  if (o.status === "PENDING") {
    return (
      <section role="status" data-status="CHECKING" data-return={returned ?? undefined} className="flex flex-col gap-4 border-t-2 border-char pt-7 md:pt-9">
        <h2 className="text-xl font-bold tracking-[-0.02em] text-char md:text-2xl">결제 결과를 확인하고 있습니다</h2>
        <p className="text-[0.9375rem] leading-relaxed text-char-2">
          결제 결과는 NAZIR 서버가 확인한 뒤 이 화면과 예매 확인에 표시됩니다. 확인이 끝나기 전에는 예매가 완료된 것이 아닙니다.
        </p>
        {returned === "success" && <p className="text-sm font-semibold text-char">확인이 끝날 때까지 다시 결제하지 마세요.</p>}
        {returned !== "success" && (
          <div>
            <Link
              href={`/booking/order?orderId=${encodeURIComponent(o.orderId)}`}
              className="inline-flex min-h-12 items-center justify-center rounded-[0.25rem] border border-rule px-6 text-[0.9375rem] text-char hover:border-char-3"
            >
              주문 확인으로 돌아가기
            </Link>
          </div>
        )}
      </section>
    );
  }
  const ui = ORDER_STATUS_UI[o.status];
  return (
    <section role={ui.tone === "error" ? "alert" : "status"} data-status={o.status} className="flex flex-col gap-4 border-t-2 border-char pt-7 md:pt-9">
      <h2 className="text-xl font-bold tracking-[-0.02em] text-char md:text-2xl">{ui.title}</h2>
      <p className="text-[0.9375rem] leading-relaxed text-char-2">{ui.body}</p>
      <p className="text-sm text-char-3">{ui.seats}</p>
    </section>
  );
}
