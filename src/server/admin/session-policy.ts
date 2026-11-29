/** Provisional session policy from DATABASE.md; production adoption requires Q-015 review. */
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
/** Explicit capability allowlist; unknown actions fail closed. Draft Q-015. */
const STAFF = new Set(['READ', 'SEAT_BLOCK', 'SEAT_UNBLOCK', 'PAYMENT_REQUERY', 'REFUND_REQUEST', 'REFUND_RECORD', 'REFUND_VERIFY', 'REFUND_WITHDRAW', 'REVIEW_GENERAL', 'OUTBOX_RETRY']);
const SUPER = new Set(['REVIEW_WITH_EVIDENCE', 'ADMIN_MANAGE']);
export function adminCan(role: string, action: string): boolean {
  return (role === 'STAFF' || role === 'SUPER_ADMIN') && (STAFF.has(action) || (role === 'SUPER_ADMIN' && SUPER.has(action)));
}
