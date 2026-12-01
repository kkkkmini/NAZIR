/**
 * Payment-method policy snapshot (A-030 / A-058, migration 20261201150000_payment_method_policy_snapshot). Pure.
 *
 * Written ONCE, in the payment-start transaction, from the single payment-method configuration in force at that
 * moment; immutable afterwards (DB trigger). Tx2 judges an approval against the snapshot of THAT attempt — never against
 * the current configuration (no fallback).
 *
 * v1 shape: {"v": 1, "card": boolean, "cardCompanies": string[], "easyPayProviders": string[]} (exact keys; the DB CHECK
 * enforces keys and JSON types, this module also checks the values against the code vocabularies).
 *
 * Reading (`allowListFromSnapshot`):
 *   ok       → the stored allow-list
 *   missing  → NULL (attempts created before the column existed; never backfilled)      ┐ fail-closed: an EMPTY
 *   invalid  → wrong version / shape / unknown value (should be impossible under the CHECK) ┘ allow-list — the approval
 *              is recorded as EXCESS + REVIEW_REQUIRED + DISALLOWED_METHOD (CRITICAL); nothing is sold automatically.
 */
import { CARD_COMPANY_CODE } from "../config/runtime-config";
import type { MethodAllowList } from "./state-machine";

export const POLICY_SNAPSHOT_VERSION = 1;

export interface PolicySnapshotV1 {
  v: 1;
  card: boolean;
  cardCompanies: string[];
  easyPayProviders: string[];
}

const EASY = new Set<string>(["TOSSPAY", "NAVERPAY", "KAKAOPAY"]);
const EMPTY: MethodAllowList = Object.freeze({ card: false, cardCompanies: Object.freeze([]) as readonly string[], easyPayProviders: Object.freeze([]) as readonly string[] });

/** Snapshot of an allow-list (payment start). Throws on a value outside the vocabularies — never stores a bad snapshot. */
export function snapshotOf(allow: MethodAllowList): PolicySnapshotV1 {
  const s: PolicySnapshotV1 = { v: 1, card: allow.card, cardCompanies: [...allow.cardCompanies], easyPayProviders: [...allow.easyPayProviders] };
  if (validate(s) === null) throw new Error("payment policy snapshot: allow-list outside the known vocabularies");
  return s;
}

function stringList(v: unknown, isAllowed: (value: string) => boolean): string[] | null {
  if (!Array.isArray(v)) return null;
  const out: string[] = [];
  for (const x of v) {
    if (typeof x !== "string" || !isAllowed(x) || out.includes(x)) return null;
    out.push(x);
  }
  return out;
}

function validate(raw: unknown): MethodAllowList | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const keys = Object.keys(o).sort().join(",");
  if (keys !== "card,cardCompanies,easyPayProviders,v") return null;
  if (o.v !== POLICY_SNAPSHOT_VERSION || typeof o.card !== "boolean") return null;
  const cardCompanies = stringList(o.cardCompanies, (value) => CARD_COMPANY_CODE.test(value));
  const easyPayProviders = stringList(o.easyPayProviders, (value) => EASY.has(value));
  if (cardCompanies === null || easyPayProviders === null) return null;
  return { card: o.card, cardCompanies, easyPayProviders };
}

export type SnapshotReading = { status: "ok"; allowList: MethodAllowList } | { status: "missing" | "invalid"; allowList: MethodAllowList };

/** The allow-list Tx2 must use for this attempt. missing / invalid → EMPTY (fail-closed), never the current config. */
export function allowListFromSnapshot(raw: unknown): SnapshotReading {
  if (raw === null || raw === undefined) return { status: "missing", allowList: EMPTY };
  const a = validate(typeof raw === "string" ? safeParse(raw) : raw);
  return a === null ? { status: "invalid", allowList: EMPTY } : { status: "ok", allowList: a };
}

function safeParse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}
