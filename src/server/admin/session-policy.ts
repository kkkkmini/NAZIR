/** Q-013/Q-015 session duration approved 2026-11-30. Runtime remains gated on MFA. */
export const ADMIN_IDLE_MS = 30 * 60_000;
export const ADMIN_ABSOLUTE_MS = 12 * 60 * 60_000;
export type AdminRole = 'STAFF' | 'SUPER_ADMIN';
export interface AdminSessionSnapshot {
  activeAdmin: boolean;
  role: string;
  status: string;
  idleExpiresAt: number;
  absoluteExpiresAt: number;
}
/** DB time must be supplied after acquiring the relevant locks. */
export function sessionUsable(session: AdminSessionSnapshot, now: number): boolean {
  return Number.isFinite(now) && session.activeAdmin && (session.role === 'STAFF' || session.role === 'SUPER_ADMIN') && session.status === 'ACTIVE' && Number.isFinite(session.idleExpiresAt) && Number.isFinite(session.absoluteExpiresAt) && now < session.idleExpiresAt && now < session.absoluteExpiresAt;
}
export function nextIdleExpiry(session: AdminSessionSnapshot, now: number): number | null {
  return sessionUsable(session, now) ? Math.min(now + ADMIN_IDLE_MS, session.absoluteExpiresAt) : null;
}
/** Q-015: refund approval/execution and recording PG execution are SUPER_ADMIN only.
 * Verification lookup is not approval/execution; settlement and unresolved actions remain separately gated.
 * Unknown capabilities fail closed. This matrix does not activate any unwired route. */
const STAFF = new Set(['READ', 'SEAT_BLOCK', 'PAYMENT_REQUERY', 'REFUND_REQUEST', 'REFUND_VERIFY', 'REFUND_WITHDRAW', 'REVIEW_GENERAL', 'OUTBOX_RETRY']);
const SUPER = new Set(['SEAT_UNBLOCK', 'REVIEW_WITH_EVIDENCE', 'ADMIN_MANAGE', 'REFUND_RECORD', 'REFUND_APPROVE', 'REFUND_EXECUTE', 'SALES_CONTROL', 'CATALOG_EDIT', 'PII_REVEAL', 'AUDIT_READ', 'BANK_RECEIPT_READ', 'BANK_RECEIPT_RECORD', 'BANK_RECEIPT_APPROVE']);
export function adminCan(role: string, action: string): boolean {
  return (role === 'STAFF' || role === 'SUPER_ADMIN') && (STAFF.has(action) || (role === 'SUPER_ADMIN' && SUPER.has(action)));
}
