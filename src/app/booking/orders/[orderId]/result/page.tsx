import { CustomerLoading } from "@/components/site/customer-loading";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { BookingStepHeader } from "@/components/booking/booking-step-header";
import { OrderResult } from "@/components/order/order-result";
import { DevNote } from "@/components/site/dev-note";
import { nazir } from "@/content/nazir";
import { connection } from "next/server";
import { catalogSource } from "@/server/catalog/catalog-source";
import { getOrderDetail } from "@/server/orders/get-order-detail";
import { Actions, HoldRemaining, ResultMark } from "@/components/order/order-parts";
import { OrderItemsTable } from "@/components/order/order-items-table";
import { formatWon, fullFmt } from "@/components/booking/format";
import { ORDER_STATUS_UI } from "@/components/order/order-status";
import { PaymentStatusPoll } from "@/components/order/payment-status-poll";
import { getOrderView } from "@/server/seats/get-seat-map";

export const metadata: Metadata = { title: "결제 결과 | 뮤지컬 〈나지르〉 | NAZIR" };

/**
 * A3-5 결제 결과 (IA §4.1·4.2, User Flow 0.2·AF-10~AF-13b, API §4.7·4.8).
 * 결제창 복귀 후 서버가 처리한 주문 상태를 조회해 표시만 한다. 결제 성공 여부를 화면이 판단하지 않는다.
 * - DB 출처: Step 7 주문 조회 권한(예매·조회 인증 또는 주문 접근 세션)으로 읽은 서버 상태만 표시한다. 결제창 복귀(`?return=success|fail`)는
 *   결제 결과가 아니다 — 복귀 Route가 서버에서 승인 확인(Unit 5)을 마친 뒤의 DB 상태를 보여 주고, 확인 중이면 §4.8을 polling한다.
 * - local/test: [DEV] 개발용 주문 상태.
 */
export default function PaymentResultPage(props: PageProps<"/booking/orders/[orderId]/result">) {
  return (
    <div className="theme-a flex flex-1 flex-col">
      <BookingStepHeader current={4} showTitle={nazir.title} tone="light" />
      <main className="flex-1">
        <div className="mx-auto flex w-full max-w-[45rem] flex-col gap-5 px-5 py-6 pb-12 sm:px-8 md:gap-9 md:py-12">
          <h1 className="text-[1.375rem] font-bold tracking-[-0.03em] text-char md:text-[1.75rem]">결제 결과</h1>
          <Suspense fallback={<CustomerLoading label="예매 정보를 불러오는 중"/>}>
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
  const r = await getOrderDetail(orderId);
  if (r.kind !== "live") {
    const auth = r.kind === "identity-required";
    return (
      <section className="flex flex-col items-start gap-2.5 border-y border-rule py-12 md:py-16" data-result-unavailable={r.kind}>
        <h2 className="text-xl font-bold text-char">{auth ? "본인인증 후 확인할 수 있습니다" : "주문 정보를 찾을 수 없습니다"}</h2>
        <p className="text-[0.9375rem] text-char-2">
          {auth
            ? "결제 결과는 결제를 진행한 브라우저에서 확인하거나, 예매 확인에서 본인인증 후 확인할 수 있습니다. 결제가 실패한 것으로 판단하지 마세요."
            : "주문 정보가 없거나 이 인증 정보로 볼 수 없는 주문입니다."}
        </p>
        <Link href="/orders" className="text-sm font-medium text-char underline underline-offset-4" data-action="go-lookup">
          예매 확인으로 이동
        </Link>
      </section>
    );
  }
  // The DB state only. A window redirect is not a result: PENDING means nothing was confirmed (decline, window
  // closed, refused return) and the buyer may retry within the hold time; CONFIRMING / UNKNOWN keep polling.
  const o = r;
  const ui = ORDER_STATUS_UI[o.status];
  const detailHref = `/orders/${encodeURIComponent(o.orderId)}`;
  const actions = ui.actions;
  return (
    <div className="flex flex-col gap-7 md:gap-9">
      <section role={ui.tone === "error" ? "alert" : "status"} data-status={o.status} data-return={returned ?? undefined} className="flex flex-col gap-4 border-t-2 border-char pt-7 md:pt-9">
        <div className="flex items-start gap-3.5">
          <ResultMark kind={o.status === "PAID" ? "done" : ui.poll ? "waiting" : "notice"} />
          <div className="flex min-w-0 flex-col gap-2">
            <h2 className="text-xl font-bold tracking-[-0.02em] text-char md:text-2xl">{ui.title}</h2>
            <p className="text-[0.9375rem] leading-relaxed text-char-2">{ui.body}</p>
            <p className="text-sm text-char-3">{ui.seats}</p>
          </div>
        </div>
        {o.status === "PENDING" && returned === "fail" && (
          <p className="border-l-2 border-char bg-wash px-4 py-3 text-sm text-char-2" data-return-fail>
            결제가 완료되지 않았습니다. 좌석 확보 시간 안에는 다시 결제할 수 있습니다.
          </p>
        )}
        {ui.noRepay && <p className="text-sm font-semibold text-char">다시 결제하지 마세요. 결과가 확인되면 이 화면과 예매 확인에 표시됩니다.</p>}
        {o.status === "PENDING" && o.holdExpiresAt && <HoldRemaining holdExpiresAt={o.holdExpiresAt} serverNow={o.serverNow} />}
        {ui.poll && o.latestPayment && <PaymentStatusPoll orderId={o.orderId} paymentId={o.latestPayment.paymentId} orderStatus={o.status} />}
      </section>

      <section aria-labelledby="result-summary" className="flex flex-col gap-3">
        <h2 id="result-summary" className="text-[0.9375rem] font-bold text-char md:text-base">
          주문 내역
        </h2>
        <p className="text-[0.9375rem] text-char">
          뮤지컬 〈{o.show.title}〉 · <span className="tabular-nums">{fullFmt.format(new Date(o.session.startsAt))}</span>
        </p>
        <OrderItemsTable items={o.items.map((i) => ({ sessionSeatId: i.seatId, label: i.label, price: i.price }))} />
        <p className="flex items-baseline justify-between tabular-nums">
          <span className="text-sm text-char-2">합계 {o.items.length}석</span>
          <span className="text-lg font-bold text-char">{formatWon(o.totalAmount)}</span>
        </p>
        <p className="text-xs text-char-3">예매 번호 {o.orderNumber}</p>
      </section>

      <Actions
        orderId={o.orderId}
        sessionId={o.session.id}
        actions={actions}
        canPay={o.canPay}
        canCancel={o.canCancel}
        laterHref="/orders"
        confirmationHref={detailHref}
        live
      />
    </div>
  );
}
