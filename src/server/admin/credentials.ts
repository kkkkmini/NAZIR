/** Administrator-only credentials. Proposed format; no existing hashes are migrated. */
import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { ADMIN_REMEMBER_ABSOLUTE_MS } from './session-policy';

const N = 32768, r = 8, p = 3;
const OPTIONS = { N, r, p, maxmem: 64 * 1024 * 1024 };
const FORMAT = /^scrypt\$32768\$8\$3\$([A-Za-z0-9_-]{22})\$([A-Za-z0-9_-]{43})$/;
function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => scrypt(password, salt, 32, OPTIONS, (error, key) => error ? reject(error) : resolve(key)));
}
function validPassword(password: unknown): password is string {
  return typeof password === 'string' && Buffer.byteLength(password, 'utf8') <= 1024 && password.length > 0;
}
export async function hashAdminPassword(password: string): Promise<string> {
  if (!validPassword(password)) throw new Error('Invalid password length');
  const salt = randomBytes(16);
  const key = await derive(password, salt);
  return `scrypt$32768$8$3$${salt.toString('base64url')}$${key.toString('base64url')}`;
}
/** Unknown accounts and malformed hashes still incur the same KDF cost. */
export async function verifyAdminPassword(password: unknown, stored: string | null): Promise<boolean> {
  if (!validPassword(password)) return false;
  const match = stored?.match(FORMAT);
  const salt = match ? Buffer.from(match[1], 'base64url') : Buffer.alloc(16);
  const expected = match ? Buffer.from(match[2], 'base64url') : Buffer.alloc(32);
  const actual = await derive(password, salt);
  return timingSafeEqual(actual, expected) && !!match;
}
export const ADMIN_COOKIE = '__Host-nz_admin';
export function newAdminToken(): string { return randomBytes(32).toString('base64url'); }
export function adminTokenHash(token: string): string {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error('Invalid admin token');
  return createHash('sha256').update(token).digest('hex');
}
export function adminCookie(token: string, maxAge: number): string {
  if (!Number.isSafeInteger(maxAge) || maxAge < 0 || maxAge > ADMIN_REMEMBER_ABSOLUTE_MS / 1000 || (maxAge === 0 ? token !== '' : !/^[A-Za-z0-9_-]{43}$/.test(token))) throw new Error('Invalid admin cookie');
  return `${ADMIN_COOKIE}=${token}; Max-Age=${maxAge}; Path=/; Secure; HttpOnly; SameSite=Strict`;
}
