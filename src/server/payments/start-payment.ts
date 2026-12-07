/**
 * Payment start — POST /api/v1/orders/{orderId}/payments (API_SPEC §4.6 as changed 2026-11-29, Step 6 unit 4;
 * DECISIONS Q-011, D-010, D-011, D-012, A-017, A-039).
 *
 * Called by the checkout page from the Toss payment window's `paymentRequest` event, i.e. AFTER the buyer chose the
 * method in the window (no method picker in NAZIR). It creates the READY attempt the window then requests payment for.
 * Nothing here confirms anything or calls the provider: the window, `paymentRequest`, and the success / fail redirects
 * are not payment results (confirmation is Unit 5, server side only).
 *
 * ONE booking transaction (READ COMMITTED, Step 5 runner):
 *   identity session row (BOOKING, this browser) → idempotency record (scope includes the order id) → purchase_quotas →
 *   orders → the order's payments (id order) → DB decision instant → writes
 * Checks under the locks (each refusal writes nothing):
 *   order of another subject / missing                         404 NOT_FOUND
 *   order PAYMENT_CONFIRMING / PAYMENT_UNKNOWN / REVIEW_REQUIRED, or a CONFIRMING / UNKNOWN attempt  409 PAYMENT_IN_PROGRESS
 *   order EXPIRED, or hold_expires_at already passed           422 HOLD_EXPIRED
 *   remaining hold < 90 s (DB clock, exactly 90 s is allowed)  422 HOLD_TIME_INSUFFICIENT (Q-011; never extended)
 *   any other non-PENDING order                                409 INVALID_STATE_TRANSITION
 *   sales closed / session started                             422 SALES_NOT_OPEN
 *   holds / items inconsistent                                 409 INVALID_STATE_TRANSITION
 * Writes: an existing READY attempt → CANCELED (+ log, A-017), new READY attempt (requested method = the window's
 * choice, requested_amount = orders.total_amount, a fresh 128-bit merchant reference = Toss orderId,
 * checkout_expires_at = hold_expires_at), its status log, the idempotency result. The client never sends an amount.
 */
import { createHash, randomBytes } from "node:crypto";
import type { PaymentMethodsConfig, PaymentProviderKind } from "../config/runtime-config";
import { runBookingTx, type BookingTxDeps } from "../booking/tx";
import { acquireIdempotency, completeIdempotency, idempotencyOwnerHash, requestHash } from "../booking/idempotency";
import { lockBookingSession } from "../booking/session-lock";
import { paymentCreationMethodColumns } from "../db/payment-method";
import type { SqlExecutor } from "../db/sql";
import { AppError } from "../lib/errors";
import { SALES_CUTOFF_SQL } from "../catalog/sales-cutoff";
import { RateLimiter, type RateLimiterDeps } from "../rate-limit/service";
import { snapshotOf } from "./policy-snapshot";
import { approvalAllowList, checkRequestedMethod, type RequestedMethod } from "./method-policy";
import { canStartPayment, ORDER_SEATS_PROTECTED } from "./state-machine";
import { lockOrderForPayment, lockOrderPayments, readOrderHolds, UUID } from "./tx-common";

/** Q-011 / A-058 (user decision 2026-12-01): minimum remaining hold to START a payment. Not a completion guarantee. */
export const MIN_HOLD_REMAINING_FOR_START_MS = 90_000;

/** Q-011 on the DB-measured remaining hold (µs): ≤ 0 expired; < 90 s insufficient; exactly 90 s is enough. */
export function startHoldCheck(remainingUs: bigint): "EXPIRED" | "INSUFFICIENT" | "OK" {
  if (remainingUs <= BigInt(0)) return "EXPIRED";
  return remainingUs >= BigInt(MIN_HOLD_REMAINING_FOR_START_MS) * BigInt(1000) ? "OK" : "INSUFFICIENT";
}

export interface StartPaymentDeps {
  tx: BookingTxDeps;
  provider: PaymentProviderKind;
  /** Public client key (gck) for the window; null for the Mock provider (no window). */
  clientKey: string | null;
  variantKey: string | null;
  methods: PaymentMethodsConfig;
  appOrigin: string;
  rateLimit: Pick<RateLimiterDeps, "keys" | "policies">;
}

export interface StartPaymentInput {
  orderId: string;
  sessionTokenHash: string;
  bindingHash: string;
  idempotencyKeyHash: string;
  method: RequestedMethod;
}

export interface StartPaymentBody {
  paymentId: string;
  orderId: string;
  status: "READY";
  checkout: {
    provider: "TOSS" | "MOCK";
    clientKey: string | null;
    customerKey: "ANONYMOUS";
    /** Toss `orderId` = payments.merchant_payment_ref (not NAZIR's order id). */
    orderId: string;
    orderName: string;
    amount: { currency: "KRW"; value: number };
    successUrl: string;
    failUrl: string;
    variantKey: string | null;
  };
  checkoutExpiresAt: string;
  holdExpiresAt: string;
  serverNow: string;
}

/** Strict body: exactly {methodType: "CARD"} or {methodType: "EASY_PAY", easyPayProvider}. No amount, no URL. */
export function parseStartPaymentBody(raw: unknown): RequestedMethod {
  const invalid = () => new AppError("VALIDATION_FAILED", "요청 형식이 올바르지 않습니다.");
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw invalid();
  const o = raw as Record<string, unknown>;
  const keys = Object.keys(o).sort().join(",");
  if (o.methodType === "CARD" && keys === "methodType") return { methodType: "CARD" };
  if (o.methodType === "EASY_PAY" && keys === "easyPayProvider,methodType" && typeof o.easyPayProvider === "string") {
    if (o.easyPayProvider === "TOSSPAY" || o.easyPayProvider === "NAVERPAY" || o.easyPayProvider === "KAKAOPAY") return { methodType: "EASY_PAY", easyPayProvider: o.easyPayProvider };
    throw new AppError("PAYMENT_METHOD_NOT_ALLOWED", "지원하지 않는 결제수단입니다.");
  }
  if (typeof o.methodType === "string" && o.methodType !== "CARD" && o.methodType !== "EASY_PAY" && /^[A-Z_]{1,40}$/.test(o.methodType))
    throw new AppError("PAYMENT_METHOD_NOT_ALLOWED", "지원하지 않는 결제수단입니다.");
  throw invalid();
}

/** `<show title> <n>매`, at most 100 characters (Toss orderName limit). The page shows the same value before start. */
export function checkoutOrderName(showTitle: string, seatCount: number): string {
  const suffix = ` ${seatCount}매`;
  const title = showTitle.trim().replace(/\s+/g, " ");
  return (title.length + suffix.length <= 100 ? title : title.slice(0, 100 - suffix.length)) + suffix;
}

/** Toss orderId: 6–64 of [A-Za-z0-9_=-]; 18 random bytes → 24 base64url characters (144 bits). */
export function newMerchantPaymentRef(): string {
  return `nzp_${randomBytes(18).toString("base64url")}`;
}

export const paymentStartScope = (orderId: string) => `POST /orders/${orderId}/payments`;

class InProgress extends AppError {
  constructor() {
    super("PAYMENT_IN_PROGRESS", "이미 진행 중인 결제가 있습니다. 결제 결과를 확인해 주세요.");
  }
}

async function body(tx: SqlExecutor, deps: StartPaymentDeps, input: StartPaymentInput): Promise<{ status: number; body: StartPaymentBody }> {
  const s = await lockBookingSession(tx, input.sessionTokenHash, input.bindingHash);
  if (s.purpose !== "BOOKING") throw new AppError("SESSION_PURPOSE_MISMATCH", "예매용 본인인증이 필요합니다.");

  const idem = await acquireIdempotency(tx, {
    scope: paymentStartScope(input.orderId),
    ownerKeyHash: idempotencyOwnerHash(s.identity_subject_id, input.bindingHash),
    keyHash: input.idempotencyKeyHash,
    requestHash: requestHash({ methodType: input.method.methodType, easyPayProvider: input.method.methodType === "EASY_PAY" ? input.method.easyPayProvider : null }),
  });
  if (idem.kind === "replay") return { status: idem.responseStatus, body: idem.responseBody as StartPaymentBody };

  // Ownership is decided before any lock on the order's rows (no lock on another buyer's quota / order).
  const [ref] = await tx<{ identity_subject_id: string; payment_mode: string }>(`SELECT "identity_subject_id", "payment_mode" FROM "orders" WHERE "id" = $1::uuid`, [input.orderId]);
  if (!ref || ref.identity_subject_id !== s.identity_subject_id) throw new AppError("NOT_FOUND", "주문을 찾을 수 없습니다.");

  if(ref.payment_mode==="MANUAL_TRANSFER")throw new AppError("INVALID_STATE_TRANSITION","계좌이체 주문은 PG 결제를 시작할 수 없습니다.");
  const locked = await lockOrderForPayment(tx, input.orderId);
  if (!locked) throw new AppError("NOT_FOUND", "주문을 찾을 수 없습니다.");
  const order = locked.snapshot;
  const payments = await lockOrderPayments(tx, order.id);
  if (ORDER_SEATS_PROTECTED.includes(order.status) || payments.some((p) => p.status === "CONFIRMING" || p.status === "UNKNOWN")) throw new InProgress();
  if (order.status === "EXPIRED") throw new AppError("HOLD_EXPIRED", "좌석 확보 시간이 끝났습니다. 좌석을 다시 선택해 주세요.");
  if (order.status !== "PENDING") throw new AppError("INVALID_STATE_TRANSITION", "이 주문은 결제할 수 없습니다.");

  // Q-011 at the DB decision instant, read once under the locks; remaining hold in microseconds (timestamptz precision).
  const [t] = await tx<{ at: Date; remaining_us: string; hold_expires_at: Date }>(
    `SELECT c."t" AS "at", (floor(extract(epoch FROM (o."hold_expires_at" - c."t")) * 1000000))::bigint::text AS "remaining_us", o."hold_expires_at"
       FROM (SELECT clock_timestamp() AS "t") c, "orders" o WHERE o."id" = $1::uuid`,
    [order.id],
  );
  const hold = startHoldCheck(BigInt(t.remaining_us));
  if (hold === "EXPIRED") throw new AppError("HOLD_EXPIRED", "좌석 확보 시간이 끝났습니다. 좌석을 다시 선택해 주세요.");
  if (hold === "INSUFFICIENT") throw new AppError("HOLD_TIME_INSUFFICIENT", "남은 좌석 확보 시간이 부족해 결제를 시작할 수 없습니다. 좌석을 다시 선택해 주세요.");

  const [sale] = await tx<{ title: string; open: boolean }>(
    `SELECT sh."title",
            (sh."status" = 'PUBLISHED' AND ss."sales_status" = 'ON_SALE'
             AND (sh."sales_opens_at" IS NULL OR sh."sales_opens_at" <= c.t) AND (sh."sales_closes_at" IS NULL OR c.t < sh."sales_closes_at")
             AND ss."starts_at" - ${SALES_CUTOFF_SQL} > c.t) AS "open"
       FROM "show_sessions" ss JOIN "shows" sh ON sh."id" = ss."show_id"
       CROSS JOIN (SELECT clock_timestamp() AS t) c WHERE ss."id" = $1::uuid`,
    [locked.showSessionId],
  );
  if (!sale?.open) throw new AppError("SALES_NOT_OPEN", "지금은 이 회차를 결제할 수 없습니다.");

  const holds = await readOrderHolds(tx, order.id);
  const can = canStartPayment(order, payments, holds, new Date(t.at.getTime()));
  if (!can.ok) {
    if (can.reason === "PAYMENT_IN_PROGRESS") throw new InProgress();
    if (can.reason === "HOLD_EXPIRED") throw new AppError("HOLD_EXPIRED", "좌석 확보 시간이 끝났습니다. 좌석을 다시 선택해 주세요.");
    throw new AppError("INVALID_STATE_TRANSITION", "이 주문은 결제할 수 없습니다.");
  }

  const limiter = new RateLimiter({ exec: tx, ...deps.rateLimit });
  await limiter.enforce("payment.start.order", [["order", order.id]]);
  await limiter.enforce("payment.start.session", [["session", s.id]]);

  for (const id of can.cancelReady) {
    const r = await tx<{ id: string }>(`UPDATE "payments" SET "status" = 'CANCELED', "canceled_at" = now(), "updated_at" = now() WHERE "id" = $1::uuid AND "status" = 'READY' RETURNING "id"`, [id]);
    if (r.length !== 1) throw new Error("start-payment: READY attempt changed under lock");
    await tx(`INSERT INTO "payment_status_logs" ("payment_id", "from_status", "to_status", "source", "note") VALUES ($1::uuid, 'READY', 'CANCELED', 'API', 'replaced by a new payment attempt')`, [id]);
  }

  const method = paymentCreationMethodColumns(input.method.methodType);
  const merchantRef = newMerchantPaymentRef();
  const provider = deps.provider === "toss" ? "TOSS" : "MOCK";
  const nonce = randomBytes(32).toString("base64url");
  const nonceHash = createHash("sha256").update(nonce).digest("hex");
  const [p] = await tx<{ id: string; checkout_expires_at: Date }>(
    `INSERT INTO "payments" ("order_id", "provider", "merchant_payment_ref", "status", "method_type", "requested_method_type", "requested_amount", "return_nonce_hash", "checkout_expires_at", "method_policy_snapshot")
     VALUES ($1::uuid, $2, $3, 'READY', $4, $5, $6::bigint, $7, $8::timestamptz, $9::jsonb) RETURNING "id", "checkout_expires_at"`,
    [order.id, provider, merchantRef, method.method_type, method.requested_method_type, order.totalAmount.toString(), nonceHash, t.hold_expires_at.toISOString(), JSON.stringify(snapshotOf(approvalAllowList(deps.methods)))],
  );
  await tx(`INSERT INTO "payment_status_logs" ("payment_id", "from_status", "to_status", "source", "note") VALUES ($1::uuid, NULL, 'READY', 'API', $2)`, [
    p.id,
    `payment start: ${input.method.methodType === "CARD" ? "CARD" : input.method.easyPayProvider}`,
  ]);

  const seatCount = holds.length;
  const res: StartPaymentBody = {
    paymentId: p.id,
    orderId: order.id,
    status: "READY",
    checkout: {
      provider,
      clientKey: deps.clientKey,
      customerKey: "ANONYMOUS",
      orderId: merchantRef,
      orderName: checkoutOrderName(sale.title, seatCount),
      amount: { currency: "KRW", value: Number(order.totalAmount) },
      successUrl: `${deps.appOrigin}/api/v1/payments/return/toss/success?rn=${nonce}`,
      failUrl: `${deps.appOrigin}/api/v1/payments/return/toss/fail?rn=${nonce}`,
      variantKey: deps.variantKey,
    },
    checkoutExpiresAt: p.checkout_expires_at.toISOString(),
    holdExpiresAt: t.hold_expires_at.toISOString(),
    serverNow: t.at.toISOString(),
  };
  await completeIdempotency(tx, idem.recordId, { resourceType: "PAYMENT", resourceId: p.id, responseStatus: 201, responseBody: res });
  return { status: 201, body: res };
}

export async function startPayment(deps: StartPaymentDeps, input: StartPaymentInput): Promise<{ status: number; body: StartPaymentBody }> {
  if (!UUID.test(input.orderId)) throw new AppError("VALIDATION_FAILED", "요청 형식이 올바르지 않습니다.", { field: "orderId" });
  const m = checkRequestedMethod(input.method, deps.methods);
  if (m === "NOT_ALLOWED") throw new AppError("PAYMENT_METHOD_NOT_ALLOWED", "지원하지 않는 결제수단입니다.");
  if (m === "UNAVAILABLE") throw new AppError("PAYMENT_METHOD_UNAVAILABLE", "선택한 결제수단을 지금 사용할 수 없습니다.");
  if (deps.provider === "toss" && !deps.clientKey) throw new AppError("PROVIDER_UNAVAILABLE", "결제를 시작할 수 없습니다. 잠시 후 다시 시도해 주세요.");
  return runBookingTx(deps.tx, {
    name: "payment.start",
    fn: (tx) => body(tx, deps, input),
    constraints: { unique: { payments_in_progress_order_uq: () => new InProgress() } },
  });
}
