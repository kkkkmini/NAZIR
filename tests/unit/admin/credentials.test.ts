import { describe, expect, it } from 'vitest';
import { adminCookie, adminTokenHash, hashAdminPassword, newAdminToken, verifyAdminPassword } from '../../../src/server/admin/credentials';
import { adminCan, nextIdleExpiry, sessionUsable, ADMIN_REMEMBER_IDLE_MS, ADMIN_REMEMBER_ABSOLUTE_MS, freshEmailProof, ADMIN_SENSITIVE_MS } from '../../../src/server/admin/session-policy';
describe('admin credentials', () => {
  it('salts and verifies passwords, rejects wrong and unknown accounts', async () => {
    const a = await hashAdminPassword('example-password');
    const b = await hashAdminPassword('example-password');
    expect(a).not.toBe(b);
    expect(await verifyAdminPassword('example-password', a)).toBe(true);
    expect(await verifyAdminPassword('incorrect', a)).toBe(false);
    expect(await verifyAdminPassword('example-password', null)).toBe(false);
    expect(await verifyAdminPassword('example-password', 'invalid')).toBe(false);
  }, 10000);
  it('rejects oversized passwords', async () => {
    await expect(hashAdminPassword('a'.repeat(1025))).rejects.toThrow();
    expect(await verifyAdminPassword('a'.repeat(1025), null)).toBe(false);
  });
  it('uses strict host cookies and hashes random tokens', () => {
    const token = newAdminToken();
    expect(token).toHaveLength(43);
    expect(adminTokenHash(token)).toMatch(/^[a-f0-9]{64}$/);
    expect(newAdminToken()).not.toBe(token);
    expect(adminCookie(token, 43200)).toContain('Path=/; Secure; HttpOnly; SameSite=Strict');
    expect(adminCookie('', 0)).toContain('Max-Age=0');
    expect(() => adminCookie('bad;cookie', 1)).toThrow();
  });
});
describe('admin session policy', () => {
  const session = { activeAdmin: true, role: 'STAFF', status: 'ACTIVE', idleExpiresAt: 1000, absoluteExpiresAt: 2000 };
  it('rejects expired, revoked, inactive and unknown role sessions', () => {
    expect(sessionUsable(session, 999)).toBe(true);
    expect(sessionUsable(session, 1000)).toBe(false);
    expect(sessionUsable({...session, status: 'REVOKED'}, 0)).toBe(false);
    expect(sessionUsable({...session, activeAdmin: false}, 0)).toBe(false);
    expect(sessionUsable({...session, role: 'UNKNOWN'}, 0)).toBe(false);
  });
  it('caps idle renewal and never revives expired sessions', () => {
    expect(nextIdleExpiry(session, 999)).toBe(2000);
    expect(nextIdleExpiry(session, 1000)).toBeNull();
  });
  it('denies privilege escalation and unknown actions', () => {
    expect(adminCan('STAFF', 'READ')).toBe(true);
    expect(adminCan('STAFF', 'REVIEW_WITH_EVIDENCE')).toBe(false);
    expect(adminCan('SUPER_ADMIN', 'REVIEW_WITH_EVIDENCE')).toBe(true);
    expect(adminCan('SUPER_ADMIN', 'UNKNOWN')).toBe(false);
  });
});

describe('Q-015 approved capability boundaries', () => {
  it.each(['REFUND_RECORD','REFUND_APPROVE','REFUND_EXECUTE','SALES_CONTROL','CATALOG_EDIT','PII_REVEAL'])('restricts %s to SUPER_ADMIN', action => {
    expect(adminCan('STAFF', action)).toBe(false);
    expect(adminCan('SUPER_ADMIN', action)).toBe(true);
    expect(adminCan('UNKNOWN', action)).toBe(false);
  });
  it('restricts approved reserve release to SUPER_ADMIN', () => {
    expect(adminCan('STAFF', 'SEAT_UNBLOCK')).toBe(true);
    expect(adminCan('SUPER_ADMIN', 'SEAT_UNBLOCK')).toBe(true);
  });
  it.each(['READ','SEAT_BLOCK','PAYMENT_REQUERY','REFUND_REQUEST','OUTBOX_RETRY'])('preserves shared capability %s', action => {
    expect(adminCan('STAFF', action)).toBe(true);
    expect(adminCan('SUPER_ADMIN', action)).toBe(true);
  });
});

it('caps opted-in email sessions at 30 days and renews inactivity for seven days only',()=>{
 const now=1000, snapshot={activeAdmin:true,role:'SUPER_ADMIN',status:'ACTIVE',idleExpiresAt:now+1,absoluteExpiresAt:now+ADMIN_REMEMBER_ABSOLUTE_MS,remembered:true};
 expect(nextIdleExpiry(snapshot,now)).toBe(now+ADMIN_REMEMBER_IDLE_MS);
 expect(nextIdleExpiry({...snapshot,idleExpiresAt:now},now)).toBeNull();
 expect(adminCookie(newAdminToken(),ADMIN_REMEMBER_ABSOLUTE_MS/1000)).toContain('Max-Age=2592000');
 expect(()=>adminCookie(newAdminToken(),ADMIN_REMEMBER_ABSOLUTE_MS/1000+1)).toThrow();
 expect(freshEmailProof(now,now+ADMIN_SENSITIVE_MS-1,ADMIN_SENSITIVE_MS)).toBe(true);
 expect(freshEmailProof(now,now+ADMIN_SENSITIVE_MS,ADMIN_SENSITIVE_MS)).toBe(false);
 expect(freshEmailProof(now+1,now,ADMIN_SENSITIVE_MS)).toBe(false);
});
