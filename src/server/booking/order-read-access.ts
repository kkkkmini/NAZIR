/** Read-side authorization, DATABASE §11.10. Keep authorization and
 * retrieval in the same transaction. No order or payment state is mutated. */
import type { SqlExecutor } from "../db/sql";
import { BINDING_COOKIE, IDENTITY_SESSION_COOKIE, isValidToken, readCookie } from "../lib/cookies";
import { sha256Hex } from "../lib/crypto/hmac";
import { AppError } from "../lib/errors";
import { accessCookieName } from "./create-order";
import { lockBookingSession } from "./session-lock";

export interface ReadCredentials {
  bindingHash: string;
  identityHash: string | null;
  accessHash: string | null;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function normalizeOrderId(value: string): string {
  if (!uuid.test(value)) throw new AppError("VALIDATION_FAILED", "요청 형식이 올바르지 않습니다.");
  return value.toLowerCase();
}

export function readCredentials(cookie: string | null, orderId?: string): ReadCredentials {
  const binding = readCookie(cookie, BINDING_COOKIE);
  if (!isValidToken(binding)) throw new AppError("BROWSER_BINDING_REQUIRED", "브라우저 확인이 필요합니다.");
  const identity = readCookie(cookie, IDENTITY_SESSION_COOKIE);
  const access = orderId ? readCookie(cookie, accessCookieName(normalizeOrderId(orderId))) : null;
  return {
    bindingHash: sha256Hex(binding),
    identityHash: isValidToken(identity) ? sha256Hex(identity) : null,
    accessHash: isValidToken(access) ? sha256Hex(access) : null,
  };
}

const required = () => new AppError("IDENTITY_SESSION_REQUIRED", "본인인증이 필요합니다.");
const notFound = () => new AppError("NOT_FOUND", "주문을 찾을 수 없습니다.");
const mismatch = () => new AppError("BROWSER_BINDING_MISMATCH", "인증을 시작한 브라우저에서만 진행할 수 있습니다.");

export type ReadPurpose = "BOOKING" | "LOOKUP" | "ORDER_ACCESS";

export async function requireOrderListSession(tx: SqlExecutor, c: ReadCredentials) {
  if (!c.identityHash) throw required();
  const s = await lockBookingSession(tx, c.identityHash, c.bindingHash);
  if (s.purpose !== "BOOKING" && s.purpose !== "LOOKUP") throw new AppError("SESSION_PURPOSE_MISMATCH", "본인인증이 필요합니다.");
  return { subject: s.identity_subject_id, purpose: s.purpose as "BOOKING" | "LOOKUP" };
}

export async function requireOrderListSubject(tx: SqlExecutor, c: ReadCredentials): Promise<string> {
  return (await requireOrderListSession(tx, c)).subject;
}

/** A valid credential for either permitted route suffices. A mismatched token never grants access. */
export async function requireOrderReadAccess(tx: SqlExecutor, c: ReadCredentials, rawOrderId: string): Promise<ReadPurpose> {
  const orderId = normalizeOrderId(rawOrderId);
  let identityError: AppError | null = null;
  let validIdentity = false;
  if (c.identityHash) {
    let session: Awaited<ReturnType<typeof requireOrderListSession>> | undefined;
    try {
      session = await requireOrderListSession(tx, c);
    } catch (e) {
      if (!(e instanceof AppError) || !["IDENTITY_SESSION_REQUIRED", "BROWSER_BINDING_MISMATCH", "SESSION_PURPOSE_MISMATCH"].includes(e.code)) throw e;
      identityError = e;
    }
    if (session) {
      validIdentity = true;
      const rows = await tx<{ id: string }>(
        "SELECT id FROM orders WHERE id = $1::uuid AND identity_subject_id = $2::uuid", [orderId, session.subject],
      );
      if (rows.length === 1) return session.purpose;
    }
  }
  if (c.accessHash) {
    const rows = await tx<{ id: string }>(
      "UPDATE order_access_sessions SET last_used_at = now(), updated_at = now() " +
      "WHERE order_id = $1::uuid AND token_hash = $2 AND browser_binding_hash = $3 " +
      "AND scope = 'CONFIRMATION_VIEW' AND status = 'ACTIVE' AND expires_at > now() AND EXISTS (SELECT 1 FROM orders o WHERE o.id=order_access_sessions.order_id AND o.payment_mode='PG') RETURNING id",
      [orderId, c.accessHash, c.bindingHash],
    );
    if (rows.length === 1) return "ORDER_ACCESS";
    const copied = await tx<{ id: string }>(
      "SELECT id FROM order_access_sessions WHERE order_id = $1::uuid AND token_hash = $2 " +
      "AND scope = 'CONFIRMATION_VIEW' AND status = 'ACTIVE' AND expires_at > now() AND browser_binding_hash <> $3",
      [orderId, c.accessHash, c.bindingHash],
    );
    if (copied.length) throw mismatch();
  }
  if (identityError?.code === "BROWSER_BINDING_MISMATCH") throw identityError;
  if (validIdentity) throw notFound();
  if (identityError?.code === "SESSION_PURPOSE_MISMATCH") throw identityError;
  throw required();
}
