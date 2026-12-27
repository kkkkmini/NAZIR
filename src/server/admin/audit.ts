/** Audit records must be written using the caller's transaction. Never pass credentials or PII. */
import type { SqlExecutor } from '../db/sql';
export type AdminAuditAction = 'ADMIN_LOGIN' | 'ADMIN_LOGOUT' | 'ADMIN_REAUTH';
export async function auditAdminAuth(tx: SqlExecutor, adminId: string, sessionId: string, action: AdminAuditAction): Promise<void> {
  await tx(`INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id) VALUES ($1::uuid, $2, 'ADMIN_SESSION', $3::uuid) RETURNING id`, [adminId, action, sessionId]);
}
