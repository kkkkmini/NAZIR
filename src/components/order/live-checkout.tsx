"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { formatWon, timeFmt, weekdayFmt } from "@/components/booking/format";
import { apiPost, IdentityApiError } from "@/components/identity/identity-api";
import { cancelOrder } from "@/components/seats/order-api";
import type { OrderView } from "@/server/orders/order-types";
import type { PaymentMethodsView } from "@/server/payments/method-policy";
import type { LiveCheckoutWindow } from "@/server/payments/live-checkout";
import type { StartPaymentBody } from "@/server/payments/start-payment";
import { OrderItemsTable } from "./order-items-table";
import { OrderSeatMap } from "@/components/seats/order-seat-map";
import { ORDER_STATUS_UI } from "./order-status";
import { phase1Enabled } from "./payment-policy";
import { mapTossPaymentMethod } from "./toss-method";
import { formatMmSs, useServerCountdown } from "./use-server-countdown";

/**
 * A3-4 live checkout (Step 6 unit 4). NAZIR shows the order (server values only) and ONE entry button; the buyer picks
 * the method in the Toss payment window (D-010). On the window's `paymentRequest` the page calls the payment start API
 * with that method, checks the server's answer against what the window was rendered with, then requests payment
 * (redirect). Nothing here decides or shows a payment result: success / fail redirects land on a neutral "확인 중"
 * page, and the server-side confirmation is a later unit.
 */
const dateFmt = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "long", day: "numeric" });

type Phase = "idle" | "loading" | "window" | "starting" | "redirecting";

const START_ERROR: Record<string, string> = {
  HOLD_TIME_INSUFFICIENT: "남은 좌석 확보 시간이 부족해 결제를 시작할 수 없습니다. 좌석을 다시 선택해 주세요.",
  HOLD_EXPIRED: "좌석 확보 시간이 끝났습니다. 좌석을 다시 선택해 주세요.",
  PAYMENT_METHOD_NOT_ALLOWED: "NAZIR에서 사용할 수 없는 결제수단입니다. 다른 결제수단을 선택해 주세요.",
  PAYMENT_METHOD_UNAVAILABLE: "선택한 결제수단을 지금 사용할 수 없습니다. 다른 결제수단을 선택해 주세요.",
  PAYMENT_IN_PROGRESS: "이미 진행 중인 결제가 있습니다. 결제 결과를 확인해 주세요.",
  SALES_NOT_OPEN: "지금은 이 회차를 결제할 수 없습니다.",
  IDENTITY_SESSION_REQUIRED: "본인인증이 만료되었습니다. 다시 인증한 뒤 진행해 주세요.",
};
const MAPPING_ERROR = {
  UNSUPPORTED: "NAZIR에서 사용할 수 없는 결제수단입니다. 결제창에서 위 '이용 가능한 결제수단' 중 하나를 선택해 주세요. 결제는 진행되지 않았습니다.",
  NOT_ALLOWED: "지금 사용할 수 없는 결제수단입니다. 다른 결제수단을 선택해 주세요.",
  CARD_COMPANY_NOT_ALLOWED: "선택한 카드사는 지금 사용할 수 없습니다. 다른 카드사나 결제수단을 선택해 주세요.",
} as const;

interface TossWindow {
  on(event: "paymentRequest", cb: (p: { paymentMethod: unknown }) => Promise<void>): void;
  on(event: "cancel", cb: () => Promise<void>): void;
  destroy(): Promise<void>;
}

export function LiveCheckout({
  order,
  window: win,
  methods,
  minHoldRemainingMs,
  showTitle,
  testPayment = false,
}: {
  order: OrderView;
  window: LiveCheckoutWindow | null;
  methods: PaymentMethodsView;
  minHoldRemainingMs: number;
  showTitle: string;
  /** local/test Mock 결제: 결제창이 없다(서버가 Mock을 브라우저에서 조작할 경로를 두지 않음, A-024). */
  testPayment?: boolean;
}) {
  const router = useRouter();
  // Phase 1 정책(payment-policy.ts) ∩ 서버 허용 수단. 네이버페이 등 제외 수단은 서버가 허용해도 보여 주지 않고 받지 않는다.
  const allowed = phase1Enabled(methods.methods);
  const remaining = useServerCountdown(order.holdExpiresAt, order.serverNow);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const busy = useRef(false);
  const requested = useRef(false);
  const windowRef = useRef<TossWindow | null>(null);
  const asked = useRef(false);
  const pending = order.status === "PENDING";
  const [cancelStep, setCancelStep] = useState<"idle" | "confirm" | "canceling">("idle");
  const resultHref = `/booking/orders/${encodeURIComponent(order.orderId)}/result`;
  const seatsHref = `/booking/seats?session=${encodeURIComponent(order.sessionId)}`;

  useEffect(() => {
    if (pending && remaining === 0 && !asked.current) {
      asked.current = true;
      router.refresh();
    }
  }, [pending, remaining, router]);

  useEffect(
    () => () => {
      void windowRef.current?.destroy().catch(() => {});
    },
    [],
  );

  async function closeWindow() {
    const w = windowRef.current;
    windowRef.current = null;
    if (w) await w.destroy().catch(() => {});
  }

  function reset(message: string | null, isError: boolean) {
    busy.current = false;
    requested.current = false;
    setPhase("idle");
    if (isError) setError(message);
    else setNotice(message);
  }

  async function onPaymentRequest(widgets: { requestPayment: (r: Record<string, unknown>) => Promise<void> }, paymentMethod: unknown) {
    if (requested.current) return; // the window's own button pressed twice
    requested.current = true;
    setPhase("starting");
    const mapped = mapTossPaymentMethod(paymentMethod, { ids: allowed.map((m) => m.id), cardCompanies: methods.methods.find((m) => m.id === "CARD")?.cardCompanies ?? [] });
    if (!mapped.ok) {
      await closeWindow();
      return reset(MAPPING_ERROR[mapped.reason], true);
    }
    let start: StartPaymentBody;
    try {
      start = await apiPost<StartPaymentBody>(`/orders/${encodeURIComponent(order.orderId)}/payments`, mapped.body, { "Idempotency-Key": crypto.randomUUID() });
    } catch (e) {
      await closeWindow();
      const code = e instanceof IdentityApiError ? e.code : "NETWORK_ERROR";
      if (code === "PAYMENT_IN_PROGRESS" || code === "INVALID_STATE_TRANSITION") return router.push(resultHref);
      if (code === "HOLD_EXPIRED") {
        reset(START_ERROR.HOLD_EXPIRED, true);
        return router.refresh();
      }
      return reset(START_ERROR[code] ?? "결제를 시작하지 못했습니다. 잠시 후 다시 시도해 주세요.", true);
    }
    // The window was rendered with the server's amount / order name; refuse to request anything else.
    const c = start.checkout;
    if (!win || c.provider !== "TOSS" || c.amount.value !== win.amount.value || c.amount.currency !== "KRW" || c.orderName !== win.orderName || c.clientKey !== win.clientKey) {
      await closeWindow();
      reset("결제 정보가 바뀌었습니다. 화면을 새로 불러온 뒤 다시 시도해 주세요.", true);
      return router.refresh();
    }
    setPhase("redirecting");
    try {
      await widgets.requestPayment({ orderId: c.orderId, orderName: c.orderName, successUrl: c.successUrl, failUrl: c.failUrl });
    } catch (e) {
      await closeWindow();
      const code = (e as { code?: unknown } | null)?.code;
      reset(code === "USER_CANCEL" ? "결제를 취소했습니다. 좌석 확보 시간 안에 다시 시도할 수 있습니다." : "결제창을 열지 못했습니다. 잠시 후 다시 시도해 주세요.", code !== "USER_CANCEL");
    }
  }

  async function openWindow() {
    if (!win || !pending || busy.current) return;
    busy.current = true;
    requested.current = false;
    setError(null);
    setNotice(null);
    setPhase("loading");
    try {
      const { loadTossPayments, ANONYMOUS } = await import("@tosspayments/tosspayments-sdk");
      const toss = await loadTossPayments(win.clientKey);
      const widgets = toss.widgets({ customerKey: ANONYMOUS });
      await widgets.setAmount({ currency: "KRW", value: win.amount.value });
      const w = (await widgets.renderPaymentWindow({
        orderName: win.orderName,
        ...(win.variantKey ? { variantKey: { paymentMethod: win.variantKey } } : {}),
      })) as unknown as TossWindow;
      windowRef.current = w;
      w.on("paymentRequest", ({ paymentMethod }) => onPaymentRequest(widgets as unknown as { requestPayment: (r: Record<string, unknown>) => Promise<void> }, paymentMethod));
      w.on("cancel", async () => {
        windowRef.current = null;
        reset("결제를 취소했습니다. 좌석 확보 시간 안에 다시 시도할 수 있습니다.", false);
      });
      setPhase("window");
    } catch {
      await closeWindow();
      reset("결제창을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.", true);
    }
  }

  async function cancel() {
    if (busy.current || cancelStep === "canceling") return;
    busy.current = true;
    setCancelStep("canceling");
    setError(null);
    setNotice(null);
    const r = await cancelOrder(order.orderId);
    busy.current = false;
    setCancelStep("idle");
    if (!r.ok) {
      if (r.code === "PAYMENT_IN_PROGRESS" || r.code === "INVALID_STATE_TRANSITION") return router.push(resultHref);
      setError(r.code === "IDENTITY_SESSION_REQUIRED" ? "본인인증이 만료되어 취소할 수 없습니다. 좌석 확보 시간이 지나면 자동으로 반환됩니다." : r.message);
      return;
    }
    router.refresh();
  }

  const d = order.sessionStartsAt ? new Date(order.sessionStartsAt) : null;
  const tooLate = remaining !== null && remaining < minHoldRemainingMs;
  const canPay = pending && win !== null && phase === "idle" && !tooLate;
  const label =
    phase === "loading" ? "결제창을 여는 중…" : phase === "window" ? "결제창에서 결제수단을 선택해 주세요" : phase === "starting" ? "결제를 준비하는 중…" : phase === "redirecting" ? "결제창으로 이동 중…" : "결제하기";

  if (!pending) {
    const ended = order.status === "EXPIRED" || order.status === "CANCELED";
    return (
      <section role={ended ? "alert" : "status"} data-status={order.status} className="flex flex-col gap-4 border-t-2 border-char pt-7">
        <h2 className="text-xl font-bold text-char">
          {order.status === "EXPIRED" ? "좌석 확보 시간이 끝났습니다" : order.status === "CANCELED" ? "좌석 확보를 해제했습니다" : ORDER_STATUS_UI[order.status].title}
        </h2>
        <p className="text-[0.9375rem] text-char-2">
          {ended ? "확보했던 좌석은 반환되었습니다. 좌석을 다시 선택해 주세요." : "이 주문은 결제 단계를 지났습니다. 결제 결과 화면에서 상태를 확인해 주세요."}
        </p>
        <div>
          <Link href={ended ? seatsHref : resultHref} className="inline-flex min-h-12 items-center justify-center rounded-[0.25rem] bg-btn px-7 text-[0.9375rem] font-semibold text-white hover:bg-btn-hover">
            {ended ? "좌석 다시 선택" : "결제 결과 보기"}
          </Link>
        </div>
      </section>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_21rem] lg:border-t-2 lg:border-char">
      <div className="flex min-w-0 flex-col gap-8 pt-4 lg:border-r lg:border-rule lg:py-8 lg:pr-12">
        <section aria-labelledby="order-info" className="flex flex-col gap-3">
          <h2 id="order-info" className="text-[0.9375rem] font-bold text-char md:text-base">
            예매 정보
          </h2>
          <dl className="border-y border-rule text-[0.9375rem]">
            <div className="flex gap-4 border-b border-rule py-3">
              <dt className="w-24 shrink-0 text-char-2">공연</dt>
              <dd className="text-char">{showTitle}</dd>
            </div>
            <div className="flex gap-4 py-3">
              <dt className="w-24 shrink-0 text-char-2">관람일시</dt>
              <dd className="text-char">
                {d ? (
                  <>
                    {dateFmt.format(d)} ({weekdayFmt.format(d)}) <span className="tabular-nums">{timeFmt.format(d)}</span>
                  </>
                ) : (
                  "—"
                )}
              </dd>
            </div>
          </dl>
        </section>
        <section aria-labelledby="order-seats" className="flex flex-col gap-3">
          <h2 id="order-seats" className="text-[0.9375rem] font-bold text-char md:text-base">
            좌석 {order.items.length}석
          </h2>
          <OrderSeatMap items={order.items} />
          <OrderItemsTable items={order.items} />
          <p className="flex items-baseline justify-between tabular-nums">
            <span className="text-sm text-char-2">합계</span>
            <span className="text-lg font-bold text-char" data-total>
              {formatWon(order.totalAmount)}
            </span>
          </p>
        </section>
        <section aria-labelledby="pay-method" className="flex flex-col gap-2">
          <h2 id="pay-method" className="text-[0.9375rem] font-bold text-char md:text-base">
            결제수단
          </h2>
          <ul className="flex flex-wrap gap-2" data-pay-methods>
            {allowed.map((m) => (
              <li key={m.id} className="rounded-[0.25rem] border border-rule px-3 py-1.5 text-sm font-medium text-char" data-pay-method={m.id}>
                {m.label}
              </li>
            ))}
          </ul>
          <p className="text-sm text-char-2">
            결제하기를 누르면 토스페이먼츠 결제창이 열립니다. 결제창에서 위 결제수단 중 하나를 선택해 주세요. 그 밖의 수단은 결제되지 않습니다.
          </p>
        </section>
      </div>
      <aside className="flex flex-col gap-4 lg:py-8 lg:pl-8">
        <p className="flex items-baseline justify-between">
          <span className="text-sm text-char-2">좌석 확보 남은 시간</span>
          <span role="timer" aria-live="off" className="text-lg font-bold tabular-nums text-char" data-remaining-ms={remaining ?? ""}>
            {remaining === null ? "--:--" : formatMmSs(remaining)}
          </span>
        </p>
        {tooLate && remaining! > 0 && (
          <p role="alert" className="text-sm font-semibold text-char">
            남은 시간이 1분 미만이라 결제를 시작할 수 없습니다. 좌석을 다시 선택해 주세요.
          </p>
        )}
        {win === null && (
          <p role="status" className="text-sm text-char-2" data-payment-window="none">
            {testPayment
              ? "테스트 환경(Mock 결제)에서는 결제창이 열리지 않습니다. 실제 결제는 청구되지 않습니다."
              : "지금은 결제창을 열 수 없습니다. 잠시 후 다시 시도해 주세요."}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm font-semibold text-char" data-error>
            {error}
          </p>
        )}
        {notice && !error && (
          <p role="status" className="text-sm text-char-2" data-notice>
            {notice}
          </p>
        )}
        <button
          type="button"
          onClick={openWindow}
          disabled={!canPay}
          aria-busy={phase !== "idle"}
          data-action="pay"
          className="min-h-[3.25rem] w-full rounded-[0.25rem] bg-btn px-6 text-base font-semibold text-white transition-colors hover:bg-btn-hover disabled:cursor-not-allowed disabled:bg-wash disabled:text-char-3"
        >
          {label}
        </button>
        <p className="text-xs text-char-3">결제 결과는 결제창을 마친 뒤 서버 확인을 거쳐 안내합니다.</p>
        <div className="flex flex-col gap-2 border-t border-rule pt-4" data-cancel-area>
          {cancelStep === "idle" ? (
            <button
              type="button"
              onClick={() => setCancelStep("confirm")}
              disabled={phase !== "idle"}
              data-action="cancel"
              className="self-start text-sm text-char-2 underline underline-offset-4 hover:text-char disabled:cursor-not-allowed disabled:text-char-3"
            >
              좌석 확보 취소하고 다시 고르기
            </button>
          ) : (
            <div role="group" aria-label="좌석 확보 취소 확인" className="flex flex-col gap-2.5 bg-wash px-4 py-3">
              <p className="text-sm text-char">확보한 좌석을 모두 반환합니다. 같은 좌석을 다시 확보하지 못할 수 있습니다.</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={cancel}
                  disabled={cancelStep === "canceling"}
                  aria-busy={cancelStep === "canceling"}
                  data-action="cancel-confirm"
                  className="min-h-10 rounded-[0.25rem] bg-btn px-4 text-sm font-semibold text-white hover:bg-btn-hover disabled:bg-wash disabled:text-char-3"
                >
                  {cancelStep === "canceling" ? "취소하는 중…" : "좌석 반환"}
                </button>
                <button
                  type="button"
                  onClick={() => setCancelStep("idle")}
                  disabled={cancelStep === "canceling"}
                  className="min-h-10 rounded-[0.25rem] border border-rule bg-paper px-4 text-sm text-char hover:border-char"
                >
                  계속 결제
                </button>
              </div>
            </div>
          )}
          <p className="text-xs text-char-3">좌석은 바꿀 수 없습니다. 다른 좌석을 원하면 취소한 뒤 다시 예매해 주세요.</p>
        </div>
      </aside>
    </div>
  );
}
