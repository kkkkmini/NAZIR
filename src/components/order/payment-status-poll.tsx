"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { RESULT_POLLING } from "./order-status";

/**
 * While the order's payment result is not settled (PAYMENT_CONFIRMING / PAYMENT_UNKNOWN), poll the payment status API
 * (API §4.8) and re-render the server page when the ORDER status changes. Shows nothing itself and never decides a
 * result: the page renders the DB state. Stops when unmounted; fast for 3 minutes, slower afterwards.
 */
export function PaymentStatusPoll({ orderId, paymentId, orderStatus }: { orderId: string; paymentId: string; orderStatus: string }) {
  const router = useRouter();
  const [startedAt] = useState(() => Date.now());
  useEffect(() => {
    let timer: number;
    let stopped = false;
    const tick = async () => {
      try {
        const res = await fetch(`/api/v1/orders/${encodeURIComponent(orderId)}/payments/${encodeURIComponent(paymentId)}`, { credentials: "same-origin", cache: "no-store" });
        if (res.ok) {
          const body = (await res.json()) as { orderStatus?: unknown };
          if (typeof body.orderStatus === "string" && body.orderStatus !== orderStatus) {
            router.refresh();
            return;
          }
        }
      } catch {}
      if (stopped) return;
      const fast = Date.now() - startedAt < RESULT_POLLING.fastWindowMs;
      timer = window.setTimeout(tick, fast ? RESULT_POLLING.fastIntervalMs : RESULT_POLLING.slowIntervalMs);
    };
    timer = window.setTimeout(tick, RESULT_POLLING.fastIntervalMs);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [orderId, paymentId, orderStatus, router, startedAt]);
  return null;
}
