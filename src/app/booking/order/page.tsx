import { CustomerLoading } from "@/components/site/customer-loading";
import { redirect } from "next/navigation";
import {manualTransferDevEnabled} from "@/server/booking/manual-transfer-customer";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { BookingStepHeader } from "@/components/booking/booking-step-header";
import { OrderCheckout } from "@/components/order/order-checkout";
import { DevNote } from "@/components/site/dev-note";
import { nazir } from "@/content/nazir";
import { matchOrderSeats } from "@/components/seats/seat-layout";
import { connection } from "next/server";
import { LiveCheckout } from "@/components/order/live-checkout";
import { catalogSource } from "@/server/catalog/catalog-source";
import { getRuntimeConfig } from "@/server/config/server-config";
import { getLiveCheckout } from "@/server/payments/live-checkout-app";
import { getOrderView, getPaymentMethods, getSeatMap } from "@/server/seats/get-seat-map";

export const metadata: Metadata = { title: "주문 확인 | 뮤지컬 〈나지르〉 | NAZIR" };

/**
 * A3-4 주문 확인·결제수단 — A안 화이트 미니멀.
 * 확보 좌석·합계·남은 시간·주문 상태·결제수단은 서버가 준 값만 표시한다.
 * - `?orderId=`(DB 출처): 실제 주문(이 브라우저의 BOOKING 세션 소유만) + 토스페이먼츠 결제창(Step 6 unit 4). 결제수단은 결제창에서 고른다.
 * - `?hold=`(local/test 개발용): [DEV] 시뮬레이션.
 */
export default function OrderPage(props: PageProps<"/booking/order">) {
  return (
    <div className="theme-a flex flex-1 flex-col">
      <BookingStepHeader current={4} showTitle={nazir.title} tone="light" />
      <main className="flex-1">
        <div className="mx-auto flex max-w-[77.5rem] flex-col gap-5 px-5 py-6 sm:px-8 md:gap-9 md:py-12">
          <div className="flex flex-col gap-1.5">
            <h1 className="text-[1.375rem] font-bold tracking-[-0.03em] text-char md:text-[1.75rem]">주문 확인·결제</h1>
            <p className="text-sm text-char-2">예매 정보를 확인한 뒤 결제를 진행해 주세요.</p>
          </div>
          <Suspense fallback={<CustomerLoading label="예매 정보를 불러오는 중"/>}>
            <OrderLoader searchParams={props.searchParams} />
          </Suspense>
        </div>
      </main>
    </div>
  );
}

async function OrderLoader({ searchParams }: { searchParams: PageProps<"/booking/order">["searchParams"] }) {
  const { hold, orderId } = await searchParams;
  await connection();
  if (typeof orderId === "string" && manualTransferDevEnabled(process.env))redirect(`/booking/transfer?orderId=${encodeURIComponent(orderId)}`);
  if (typeof orderId === "string" && catalogSource().kind === "db") return <LiveOrder orderId={orderId} />;
  const [result, methods] = await Promise.all([getOrderView(typeof hold === "string" ? hold : undefined), getPaymentMethods()]);

  if (result.kind !== "dev-order") {
    return (
      <section className="flex flex-col items-start gap-2.5 border-y border-rule py-12 md:py-16">
        <h2 className="text-xl font-bold text-char">{result.kind === "not-ready" ? "주문 확인을 준비하고 있습니다" : "확보한 좌석 정보를 찾을 수 없습니다"}</h2>
        <p className="text-[0.9375rem] text-char-2">
          {result.kind === "not-ready" ? "좌석 확보와 결제 기능이 연결되면 이곳에서 주문을 확인할 수 있습니다." : "확보 정보가 없거나 이미 정리되었습니다. 회차를 다시 선택해 주세요."}
        </p>
        <Link href="/booking" className="text-sm font-medium text-char underline underline-offset-4">
          회차 선택으로 돌아가기
        </Link>
      </section>
    );
  }
  // 선택 좌석 위치 미리보기: 개발용 배치에서 주문 좌석이 모두 정확히 연결될 때만 쓴다(운영은 not-ready라 표시 안 함).
  const map = await getSeatMap(result.sessionId);
  const layout = matchOrderSeats(map.kind === "dev-fixture" ? map.seats : null, result.items.map((i) => i.sessionSeatId));

  return (
    <div className="flex flex-col gap-6 md:gap-9">
      <DevNote>좌석 확보·결제 시뮬레이션입니다. 실제 주문·결제가 아니며 결제 금액이 청구되지 않습니다. 좌석·가격은 임시 값입니다.</DevNote>
      <OrderCheckout
        key={`${result.orderId}:${result.status}`}
        order={result}
        methods={methods.kind === "dev-fixture" ? methods.methods : null}
        seatLayout={layout}
        showTitle={`뮤지컬 ${nazir.title}`}
        dev
      />
    </div>
  );
}

async function LiveOrder({ orderId }: { orderId: string }) {
  const r = await getLiveCheckout(orderId);
  if (r.kind !== "live") {
    return (
      <section className="flex flex-col items-start gap-2.5 border-y border-rule py-12 md:py-16">
        <h2 className="text-xl font-bold text-char">{r.kind === "session-required" ? "예매 본인인증이 필요합니다" : "주문 정보를 찾을 수 없습니다"}</h2>
        <p className="text-[0.9375rem] text-char-2">
          {r.kind === "session-required" ? "본인인증을 마친 같은 브라우저에서만 주문을 확인하고 결제할 수 있습니다." : "주문이 없거나 이 브라우저의 예매 인증과 맞지 않습니다."}
        </p>
        <Link href="/booking" className="text-sm font-medium text-char underline underline-offset-4">
          회차 선택으로 돌아가기
        </Link>
      </section>
    );
  }
  return (
    <LiveCheckout
      key={`${r.order.orderId}:${r.order.status}:${r.order.latestPayment?.paymentId ?? ""}`}
      order={r.order}
      window={r.window}
      methods={r.methods}
      minHoldRemainingMs={r.minHoldRemainingMs}
      showTitle={`뮤지컬 ${nazir.title}`}
      testPayment={getRuntimeConfig().payment.kind === "mock"}
    />
  );
}
