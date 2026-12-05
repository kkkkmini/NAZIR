/**
 * Read model of the live checkout page (/booking/order?orderId=…; Step 6 unit 4). READ ONLY: no lock, no write, no
 * session touch. It shows only server values: the order of THIS browser's BOOKING session (else not-found, never
 * another buyer's order), its seats and total, the DB hold deadline and the DB clock, the server method allowlist and
 * the PUBLIC window parameters (client key, variant key, order name). The amount the window is rendered with is
 * orders.total_amount; the start API re-reads it under lock and the page refuses to request payment if they differ.
 */
import type { PaymentMethodsConfig, PaymentProviderKind } from "../config/runtime-config";
import { runBookingTx, type BookingTxDeps } from "../booking/tx";
import type { SqlExecutor } from "../db/sql";
import type { OrderStatus, OrderView, PaymentStatus } from "../orders/order-types";
import { publicPaymentMethods, type PaymentMethodsView } from "./method-policy";
import { checkoutOrderName, MIN_HOLD_REMAINING_FOR_START_MS } from "./start-payment";
import { UUID } from "./tx-common";

export interface LiveCheckoutDeps {
  tx: BookingTxDeps;
  provider: PaymentProviderKind;
  clientKey: string | null;
  variantKey: string | null;
  methods: PaymentMethodsConfig;
}

export interface LiveCheckoutWindow {
  provider: "TOSS";
  clientKey: string;
  variantKey: string | null;
  orderName: string;
  amount: { currency: "KRW"; value: number };
}

export type LiveCheckoutResult =
  | { kind: "session-required" }
  | { kind: "not-found" }
  | {
      kind: "live";
      order: OrderView;
      orderName: string;
      minHoldRemainingMs: number;
      methods: PaymentMethodsView;
      /** null: no payment window can be opened here (Mock provider, or Toss without a client key). */
      window: LiveCheckoutWindow | null;
    };

export async function loadLiveCheckout(
  deps: LiveCheckoutDeps,
  input: { orderId: string; sessionTokenHash: string | null; bindingHash: string | null },
): Promise<LiveCheckoutResult> {
  if (!input.sessionTokenHash || !input.bindingHash) return { kind: "session-required" };
  if (!UUID.test(input.orderId)) return { kind: "not-found" };
  const orderId = input.orderId.toLowerCase();
  return runBookingTx(deps.tx, {
    name: "payment.checkout.read",
    fn: async (tx: SqlExecutor): Promise<LiveCheckoutResult> => {
      const [s] = await tx<{ identity_subject_id: string }>(
        `SELECT "identity_subject_id" FROM "identity_sessions"
          WHERE "token_hash" = $1 AND "browser_binding_hash" = $2 AND "status" = 'ACTIVE' AND "expires_at" > now() AND "purpose" = 'BOOKING'`,
        [input.sessionTokenHash, input.bindingHash],
      );
      if (!s) return { kind: "session-required" };
      const [o] = await tx<{ id: string; show_session_id: string; status: string; total_amount: string; hold_expires_at: Date; starts_at: Date; title: string; now: Date }>(
        `SELECT o."id", o."show_session_id", o."status", o."total_amount"::text AS "total_amount", o."hold_expires_at", ss."starts_at", sh."title", clock_timestamp() AS "now"
           FROM "orders" o JOIN "show_sessions" ss ON ss."id" = o."show_session_id" JOIN "shows" sh ON sh."id" = ss."show_id"
          WHERE o."id" = $1::uuid AND o."identity_subject_id" = $2::uuid`,
        [orderId, s.identity_subject_id],
      );
      if (!o) return { kind: "not-found" };
      const items = await tx<{ session_seat_id: string; price: string; seat_label: string | null; section_name: string | null; row_label: string | null; seat_number: string; svg_seat_id: string }>(
        `SELECT oi."session_seat_id", oi."price"::text AS "price", st."seat_label", st."section_name", st."row_label", st."seat_number", st."svg_seat_id"
           FROM "order_items" oi JOIN "session_seats" sst ON sst."id" = oi."session_seat_id" JOIN "seats" st ON st."id" = sst."seat_id"
          WHERE oi."order_id" = $1::uuid ORDER BY oi."session_seat_id"`,
        [o.id],
      );
      const [latest] = await tx<{ id: string; status: string }>(
        `SELECT "id", "status" FROM "payments" WHERE "order_id" = $1::uuid ORDER BY "created_at" DESC, "id" DESC LIMIT 1`,
        [o.id],
      );
      const orderName = checkoutOrderName(o.title, items.length);
      const amount = Number(o.total_amount);
      const order: OrderView = {
        orderId: o.id,
        sessionId: o.show_session_id,
        sessionStartsAt: o.starts_at.toISOString(),
        status: o.status as OrderStatus,
        items: items.map((i) => ({
          sessionSeatId: i.session_seat_id,
          label: i.seat_label ?? [i.section_name, i.row_label ? `${i.row_label}열` : null, `${i.seat_number}번`].filter(Boolean).join(" "),
          price: Number(i.price),
          seatKey: i.svg_seat_id,
        })),
        totalAmount: amount,
        holdExpiresAt: o.hold_expires_at.toISOString(),
        serverNow: o.now.toISOString(),
        latestPayment: latest ? { paymentId: latest.id, status: latest.status as PaymentStatus } : null,
        message: null,
      };
      const window: LiveCheckoutWindow | null =
        deps.provider === "toss" && deps.clientKey
          ? { provider: "TOSS", clientKey: deps.clientKey, variantKey: deps.variantKey, orderName, amount: { currency: "KRW", value: amount } }
          : null;
      return { kind: "live", order, orderName, minHoldRemainingMs: MIN_HOLD_REMAINING_FOR_START_MS, methods: publicPaymentMethods(deps.methods), window };
    },
  });
}
