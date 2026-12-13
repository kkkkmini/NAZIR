import { z } from "zod";
import { RefundLimitError } from "../admin/refund-request";
import { limitedText } from "../admin/auth-route";
import { BINDING_COOKIE, IDENTITY_SESSION_COOKIE, isValidBindingValue, isValidToken, readCookie } from "../lib/cookies";
import { sha256Hex, signVersioned } from "../lib/crypto/hmac";
import { assertCsrf } from "../lib/csrf";
import { AppError, retryAfterHeader, toErrorResponse } from "../lib/errors";
import type { Keyring, SecurityConfig } from "../lib/secrets";
import { UUID } from "../payments/tx-common";
import { acquireIdempotency, completeIdempotency, idempotencyKeyHash, idempotencyOwnerHash, parseIdempotencyKey, requestHash } from "./idempotency";
import { invalidRefund, quoteCustomerRefund, readCustomerRefunds, requestCustomerRefund } from "./customer-refund";
import { requireKakaoBookingIdentity } from "./manual-transfer-customer";
import { lockBookingSession } from "./session-lock";
import { runBookingTx, type BookingTxDeps } from "./tx";

const ids = z.array(z.string().toLowerCase().regex(UUID)).min(1).max(10)
  .refine(items => new Set(items).size === items.length);
const text = (max: number) => z.string().trim().max(max)
  .refine(value => [...value].every(char => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127));
const quoteInput = z.strictObject({ orderItemIds: ids });
const requestInput = quoteInput.extend({
  quoteToken: z.string().regex(/^\d{13}:v[1-9]\d{0,3}\.[A-Za-z0-9_-]{43}$/),
  bank: text(40).min(1),
  accountNumber: z.string().trim().max(30).regex(/^[0-9 -]+$/)
    .transform(value => value.replace(/[ -]/g, "")).pipe(z.string().regex(/^\d{6,20}$/)),
  accountHolder: text(60).min(1),
  reason: text(140).default(""),
});

export interface CustomerRefundDeps {
  enabled: () => boolean;
  security: () => SecurityConfig;
  tx: () => BookingTxDeps;
  piiKeys: () => Keyring;
}

export async function handleCustomerRefund(request: Request, orderId: string,
  action: "read" | "quote" | "request", deps: CustomerRefundDeps) {
  const headers = { "Cache-Control": "no-store" };
  try {
    if (!deps.enabled() || !UUID.test(orderId)) throw new AppError("NOT_FOUND", "예매를 찾을 수 없습니다.");
    const cookies = request.headers.get("cookie");
    const binding = readCookie(cookies, BINDING_COOKIE);
    const token = readCookie(cookies, IDENTITY_SESSION_COOKIE);
    if (!isValidBindingValue(binding ?? undefined) || !isValidToken(token)) {
      throw new AppError("IDENTITY_SESSION_REQUIRED", "예매에 사용한 카카오 계정으로 로그인해 주세요.");
    }
    const security = deps.security();
    if (action !== "read") assertCsrf(request.headers, security.appOrigin, security.csrfKeys, binding);
    let input: unknown;
    if (action !== "read") {
      if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") throw invalidRefund();
      try { input = JSON.parse(await limitedText(request)); } catch { throw invalidRefund(); }
    }
    const bindingHash = sha256Hex(binding!);
    const data = await runBookingTx(deps.tx(), { name: "transfer.customer-refund", fn: async tx => {
      const session = await lockBookingSession(tx, sha256Hex(token), bindingHash);
      await requireKakaoBookingIdentity(tx, session);
      const subjectId = session.identity_subject_id;
      if (action === "read") return readCustomerRefunds(tx, orderId, subjectId);
      if (action === "quote") {
        const parsed = quoteInput.safeParse(input);
        if (!parsed.success) throw invalidRefund();
        return quoteCustomerRefund(tx, orderId, subjectId, parsed.data.orderItemIds, security.csrfKeys);
      }
      const parsed = requestInput.safeParse(input);
      if (!parsed.success) throw invalidRefund();
      const { orderItemIds, quoteToken, ...destination } = parsed.data;
      const key = parseIdempotencyKey(request.headers.get("idempotency-key"));
      const piiKeys = deps.piiKeys();
      // Keep account data out of both the idempotency row and unkeyed hashes.
      const destinationProof = signVersioned(piiKeys, "customer-refund-idempotency", JSON.stringify(destination));
      const idem = await acquireIdempotency(tx, {
        scope: `customer.refund.${orderId}`, ownerKeyHash: idempotencyOwnerHash(subjectId, bindingHash),
        keyHash: idempotencyKeyHash(key), requestHash: requestHash({ orderItemIds: [...orderItemIds].sort(), quoteToken, destinationProof }),
      });
      if (idem.kind === "replay") return idem.responseBody;
      const result = await requestCustomerRefund(tx, orderId, subjectId, orderItemIds, quoteToken, destination, security.csrfKeys, piiKeys);
      await completeIdempotency(tx, idem.recordId, {
        resourceType: "ORDER", resourceId: orderId, responseStatus: 200, responseBody: result,
      });
      return result;
    } });
    return Response.json(data, { headers });
  } catch (error) {
    const publicError = error instanceof RefundLimitError
      ? new AppError("INVALID_STATE_TRANSITION", "지금은 선택한 좌석을 취소할 수 없습니다.") : error;
    if (!(publicError instanceof AppError)) console.error("[customer-refund] request failed", error instanceof Error ? error.name : typeof error);
    const { status, body } = toErrorResponse(publicError);
    return Response.json(body, { status, headers: { ...headers, ...retryAfterHeader(publicError) } });
  }
}
