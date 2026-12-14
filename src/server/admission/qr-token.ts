/** Server-only signing primitive. Caller supplies a dedicated admission key, never a PII/CSRF key.
 * Do not log QR payloads. Only sign issued tickets from an authorized customer order read.
 * No public route or runtime configuration is activated in this change. */
import { createHmac, timingSafeEqual } from "node:crypto";

const NUMBER = /^NZR-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KEY_ID = /^v[1-9][0-9]{0,3}$/;
const TAG = /^[A-Za-z0-9_-]{43}$/;
export type AdmissionKeys = { currentVersion: string; keys: ReadonlyMap<string, Buffer> };

function mac(key: Buffer, version: string, number: string): Buffer {
  if (key.length < 32) throw new Error("Invalid admission signing key");
  return createHmac("sha256", key).update(`nazir:admission:1:${version}:${number}`).digest();
}

export function signAdmissionQr(keys: AdmissionKeys, ticketNumber: string): string {
  const version = keys.currentVersion;
  const key = keys.keys.get(version);
  if (!key || !KEY_ID.test(version) || !NUMBER.test(ticketNumber)) throw new Error("Invalid admission signing input");
  return `NZAD1.${version}.${ticketNumber}.${mac(key, version, ticketNumber).toString("base64url")}`;
}

export function verifyAdmissionQr(keys: AdmissionKeys, raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 120) return null;
  const parts = raw.split(".");
  if (parts.length !== 4) return null;
  const [prefix, version, number, tag] = parts;
  if (prefix !== "NZAD1" || !KEY_ID.test(version) || !NUMBER.test(number) || !TAG.test(tag)) return null;
  const key = keys.keys.get(version);
  if (!key || key.length < 32) return null;
  const received = Buffer.from(tag, "base64url");
  if (received.length !== 32 || received.toString("base64url") !== tag) return null;
  return timingSafeEqual(received, mac(key, version, number)) ? number : null;
}
