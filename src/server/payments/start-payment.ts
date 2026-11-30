/**
 * Payment start — POST /api/v1/orders/{orderId}/payments, the domain part (Step 6 1차-A, API_SPEC §4.6, DATABASE §7.1,
 * A-001, A-005, A-017, D-012, D1 = Q-011 90 seconds, D6). ONE booking transaction:
 *   1. this browser's identity session row (lockBookingSession; BOOKING only — 403 SESSION_PURPOSE_MISMATCH)
 *   2. owner check: the order's subject = the session's subject (otherwise 404, existence not revealed)
 *   3. idempotency record (scope "POST /orders/{orderId}/payments", owner = subject + binding) → exact replay stops here
 *   4. method offered right now (single method configuration) — otherwise 422 PAYMENT_METHOD_UNAVAILABLE
 *   5. purchase_quotas → orders → payments of the order (FOR UPDATE, §13.2), then decide with the DB clock read once:
 *      canStartPayment (no CONFIRMING/UNKNOWN attempt, order PENDING, holds ACTIVE, hold not expired) and the minimum
 *      remaining hold time (D1: hold_expires_at − now ≥ 90 s, else 422 HOLD_TIME_INSUFFICIENT)
 *   6. writes: the previous READY attempt → CANCELED (A-001: confirm was never called, nothing was charged), a NEW READY
 *      attempt (requested_method_type fixed, amount = orders.total_amount, merchant_payment_ref = 192-bit random,
 *      checkout_expires_at = hold_expires_at, method_policy_snapshot = the allow-list in force NOW — A-030 / A-058, immutable),
 *      payment logs, idempotency COMPLETED with the response snapshot.
 * The amount never comes from the client. No provider is called (the browser SDK opens the payment window itself).
 *
 * Return nonce (2026-11-30, Step 6 stabilisation): a fresh 256-bit nonce goes into successUrl / failUrl as `rn`, its
 * sha256 into return_nonce_hash. The return route checks it when present (a wrong one is refused) and, with
 * PAYMENT_RETURN_NONCE_REQUIRED=true, requires it. Whether Toss keeps the extra query on the redirect is unverified
 * (SBX-10) — hence optional by default. The raw nonce is part of the response, so it is also in the stored idempotency
 * snapshot (needed for an exact replay); anyone who can read that table can read merchant references too.
 */
import { createHash, randomBytes } from "node:crypto";
import type { SqlExecutor } from "../db/sql";
import type { Keyring } from "../lib/secrets";
import type { PolicyName, RateLimitPolicy } from "../rate-limit/policies";
import { RateLimiter, RateLimitUnavailableError } from "../rate-limit/service";
import { acquireIdempotency, completeIdempotency, idempotencyOwnerHash, requestHash } from "../booking/idempotency";
import { lockBookingSession } from "../booking/session-lock";
import { runBookingTx, type BookingTxDeps } from "../booking/tx";
import { AppError } from "../lib/errors";
import { enabledMethod, type PaymentMethodConfig, type RequestableMethod } from "./method-config";
import { snapshotOf } from "./policy-snapshot";
import type { PaymentProviderName } from "./providers/types";
import { canStartPayment } from "./state-machine";
import { UUID, lockOrderForPayment, lockOrderPayments, readOrderHolds } from "./tx-common";

/** D1 (user decision 2026-11-29, Q-011): minimum remaining hold time to start a payment. */
export const MIN_START_HOLD_MS = 90_000;
export const PAYMENT_START_SCOPE_PREFIX = "POST /orders/";

/** D1: is the remaining hold time (DB clock) enough to start a payment? */
export function holdTimeSufficient(remainingMs: number): boolean {
  return Number.isFinite(remainingMs) && remainingMs >= MIN_START_HOLD_MS;
}

export interface StartPaymentDeps {
  tx: BookingTxDeps;
  methods: PaymentMethodConfig;
  provider: PaymentProviderName;
  /** Public client key for the browser SDK (Toss 결제창형 `gck`); a fixed marker for the Mock. */
  clientKey: string;
  appOrigin: string;
  orderName: (seatCount: number) => string;
  random?: (n: number) => Buffer;
  /** Payment-start rate limits (counted in the start transaction; an exact idempotent replay is not counted). */
  rateLimit: { keys: Keyring; policies: Map<PolicyName, RateLimitPolicy> };
}

export interface StartPaymentInput {
  orderId: string;
  method: RequestableMethod;
  sessionTokenHash: string;
  bindingHash: string;
  idempotencyKeyHash: string;
}

export interface CheckoutBody {
  paymentId: string;
  checkoutExpiresAt: string;
  checkout: {
    provider: PaymentProviderName;
    clientKey: string;
    customerKey: "ANONYMOUS";
    orderId: string;
    orderName: string;
    amount: { value: number; currency: "KRW" };
    variantKey: string;
    successUrl: string;
    failUrl: string;
  };
}

export interface StartPaymentResult {
  status: 201;
  body: CheckoutBody;
  replayed: boolean;
  canceledReady: string[];
}

const notFound = () => new AppError("NOT_FOUND", "주문을 찾을 수 없습니다.");

/** 192-bit random Toss orderId (6–64 of A-Za-z0-9_=-). Unguessable: the success route's first-line check relies on it. */
export function newMerchantPaymentRef(random: (n: number) => Buffer = randomBytes): string {
  return `nzp_${random(24).toString("base64url")}`;
}

/** payment.start.order / payment.start.session (DRAFT numbers, overridable). A store failure fails closed (503). */
async function enforceStartRateLimits(tx: SqlExecutor, deps: StartPaymentDeps, sessionId: string, orderId: string) {
  const limiter = new RateLimiter({ exec: tx, keys: deps.rateLimit.keys, policies: deps.rateLimit.policies });
  const checks: [PolicyName, [string, string][]][] = [
    ["payment.start.order", [["order", orderId]]],
    ["payment.start.session", [["session", sessionId]]],
  ];
  for (const [policy, parts] of checks) {
    let d;
    try {
      d = await limiter.consume(policy, parts);
    } catch (e) {
      if (e instanceof RateLimitUnavailableError) {
        console.error("[payment-start] rate limit store unavailable:", e.causeName);
        throw new AppError("RATE_LIMIT_UNAVAILABLE", "일시적으로 요청을 처리할 수 없습니다. 잠시 후 다시 시도해 주세요.");
      }
      throw e;
    }
    if (!d.allowed)
      throw new AppError("RATE_LIMITED", "결제 시도 횟수를 초과했습니다. 잠시 후 다시 시도해 주세요.", { retryAt: d.retryAt!.toISOString(), retryAfterSeconds: d.retryAfterSeconds });
  }
}

async function body(tx: SqlExecutor, deps: StartPaymentDeps, input: StartPaymentInput): Promise<StartPaymentResult> {
  const s = await lockBookingSession(tx, input.sessionTokenHash, input.bindingHash);
  if (s.purpose !== "BOOKING") throw new AppError("SESSION_PURPOSE_MISMATCH", "예매용 본인인증이 필요합니다.");
  const [ref] = await tx<{ identity_subject_id: string }>(`SELECT "identity_subject_id" FROM "orders" WHERE "id" = $1::uuid`, [input.orderId]);
  if (!ref || ref.identity_subject_id !== s.identity_subject_id) throw notFound();

  const idem = await acquireIdempotency(tx, {
    scope: `${PAYMENT_START_SCOPE_PREFIX}${input.orderId}/payments`,
    ownerKeyHash: idempotencyOwnerHash(s.identity_subject_id, input.bindingHash),
    keyHash: input.idempotencyKeyHash,
    requestHash: requestHash({ orderId: input.orderId, methodType: input.method }),
  });
  if (idem.kind === "replay") return { status: 201, body: idem.responseBody as CheckoutBody, replayed: true, canceledReady: [] };

  await enforceStartRateLimits(tx, deps, s.id, input.orderId);

  const method = enabledMethod(deps.methods, input.method);
  if (!method) throw new AppError("PAYMENT_METHOD_UNAVAILABLE", "지금은 이 결제수단을 사용할 수 없습니다.");

  const locked = await lockOrderForPayment(tx, input.orderId);
  if (!locked) throw notFound();
  const order = locked.snapshot;
  const payments = await lockOrderPayments(tx, input.orderId);
  const holds = await readOrderHolds(tx, input.orderId);
  const [clock] = await tx<{ now: Date; remaining_ms: unknown }>(
    `SELECT clock_timestamp() AS "now", floor(extract(epoch FROM ("hold_expires_at" - clock_timestamp())) * 1000)::bigint AS "remaining_ms" FROM "orders" WHERE "id" = $1::uuid`,
    [input.orderId],
  );
  const remainingMs = Number(clock.remaining_ms);
  const decision = canStartPayment(order, payments, holds, remainingMs > 0 ? clock.now : order.holdExpiresAt);
  if (!decision.ok) {
    if (decision.reason === "PAYMENT_IN_PROGRESS") throw new AppError("PAYMENT_IN_PROGRESS", "결제 결과를 확인하고 있는 주문입니다. 다시 결제하지 마세요.");
    if (decision.reason === "HOLD_EXPIRED") throw new AppError("HOLD_EXPIRED", "좌석 점유 시간이 지났습니다. 다시 예매해 주세요.");
    if (decision.reason === "INCONSISTENT_STATE") {
      console.error(`[payment-start] order left untouched: inconsistent state order=${input.orderId}`);
      throw new AppError("PAYMENT_IN_PROGRESS", "지금은 결제를 시작할 수 없습니다. 잠시 후 다시 확인해 주세요.");
    }
    throw new AppError("INVALID_STATE_TRANSITION", "결제를 시작할 수 없는 주문입니다.");
  }
  if (!holdTimeSufficient(remainingMs))
    throw new AppError("HOLD_TIME_INSUFFICIENT", "좌석 점유 시간이 얼마 남지 않아 결제를 시작할 수 없습니다. 취소 후 다시 예매해 주세요.", { remainingSeconds: Math.max(0, Math.floor(remainingMs / 1000)) });

  for (const id of decision.cancelReady) {
    const r = await tx<{ id: string }>(`UPDATE "payments" SET "status" = 'CANCELED', "canceled_at" = now(), "updated_at" = now() WHERE "id" = $1::uuid AND "status" = 'READY' RETURNING "id"`, [id]);
    if (r.length !== 1) throw new Error("payment start: READY attempt changed under lock");
    await tx(`INSERT INTO "payment_status_logs" ("payment_id", "from_status", "to_status", "source", "note") VALUES ($1::uuid, 'READY', 'CANCELED', 'API', 'replaced by a new payment attempt')`, [id]);
  }

  const random = deps.random ?? randomBytes;
  const merchantRef = newMerchantPaymentRef(random);
  const nonce = random(32).toString("base64url");
  const nonceHash = createHash("sha256").update(nonce, "utf8").digest("hex");
  const [p] = await tx<{ id: string; checkout_expires_at: Date }>(
    `INSERT INTO "payments" ("order_id", "provider", "merchant_payment_ref", "status", "method_type", "requested_method_type",
                             "requested_amount", "currency", "return_nonce_hash", "checkout_expires_at", "method_policy_snapshot")
     SELECT o."id", $2, $3, 'READY', $4, $4, o."total_amount", 'KRW', $5, o."hold_expires_at", $6::jsonb FROM "orders" o WHERE o."id" = $1::uuid
     RETURNING "id", "checkout_expires_at"`,
    [input.orderId, deps.provider, merchantRef, input.method, nonceHash, JSON.stringify(snapshotOf(deps.methods.allowList))],
  );
  await tx(`INSERT INTO "payment_status_logs" ("payment_id", "from_status", "to_status", "source", "note") VALUES ($1::uuid, NULL, 'READY', 'API', $2)`, [p.id, `payment started (${input.method})`]);

  const amount = Number(order.totalAmount);
  if (!Number.isSafeInteger(amount)) throw new Error("payment start: amount exceeds the JSON-safe integer range");
  const responseBody: CheckoutBody = {
    paymentId: p.id,
    checkoutExpiresAt: p.checkout_expires_at.toISOString(),
    checkout: {
      provider: deps.provider,
      clientKey: deps.clientKey,
      customerKey: "ANONYMOUS",
      orderId: merchantRef,
      orderName: deps.orderName(holds.length),
      amount: { value: amount, currency: "KRW" },
      variantKey: method.variantKey,
      successUrl: `${deps.appOrigin}/payments/return/${deps.provider.toLowerCase()}/success?rn=${nonce}`,
      failUrl: `${deps.appOrigin}/payments/return/${deps.provider.toLowerCase()}/fail?rn=${nonce}`,
    },
  };
  await completeIdempotency(tx, idem.recordId, { resourceType: "PAYMENT", resourceId: p.id, responseStatus: 201, responseBody });
  return { status: 201, body: responseBody, replayed: false, canceledReady: decision.cancelReady };
}

export async function startPayment(deps: StartPaymentDeps, input: StartPaymentInput): Promise<StartPaymentResult> {
  if (!UUID.test(input.orderId)) throw new AppError("VALIDATION_FAILED", "요청 형식이 올바르지 않습니다.", { field: "orderId" });
  return runBookingTx(deps.tx, { name: "payment.start", fn: (tx) => body(tx, deps, input) });
}
