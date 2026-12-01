/**
 * Payment-method configuration — the ONE source shared by GET /payment-methods, POST /orders/{id}/payments and the Tx2
 * approval policy (Step 6 1차-A, D-010, D-011, D-012, A-030, D6 of the 2026-11-29 decision). Pure: no I/O.
 *
 * Variables (user-approved 2026-11-29):
 *   PAYMENT_METHODS_ENABLED     comma list of CARD, EASY_PAY
 *   PAYMENT_CARD_COMPANIES      comma list of Toss English card company codes (toss-mapping TOSS_CARD_COMPANIES)
 *   PAYMENT_EASY_PAY_PROVIDERS  comma list of KAKAOPAY, TOSSPAY, NAVERPAY (D-011, Q-017 changed 2026-12-01: Kakao Pay is a
 *                               phase-1 method). Supported ≠ enabled: a provider is offered only when listed here —
 *                               Kakao Pay stays unlisted until the contract and a real test (operations decision).
 *   TOSS_VARIANT_KEY_CARD       variantKey of the card-only Toss payment UI (printable ASCII, 1–100)
 *   TOSS_VARIANT_KEY_EASY_PAY   variantKey of the easy-pay-only Toss payment UI
 * Policy (fail-closed):
 *   - a malformed value (unknown token, duplicate, empty entry, bad variantKey) is a startup violation;
 *   - a missing value only DISABLES the method it belongs to: CARD needs to be listed + at least one card company + its
 *     variantKey; EASY_PAY needs to be listed + at least one provider + its variantKey. Nothing enabled = nothing offered
 *     (payment start answers 422 PAYMENT_METHOD_UNAVAILABLE). D-012: only approved methods are ever exposed.
 *   - local/test with PAYMENT_PROVIDER=mock and NONE of the five set: documented development defaults (no real key).
 * The resulting `allowList` is exactly the MethodAllowList the Tx2 policy checks the approval against (A-030).
 */
import type { RuntimeEnv } from "../config/runtime-config";
import { TOSS_CARD_COMPANIES } from "./providers/toss-mapping";
import type { MethodAllowList } from "./state-machine";

type Env = Record<string, string | undefined>;

export const PAYMENT_METHOD_VARS = [
  "PAYMENT_METHODS_ENABLED",
  "PAYMENT_CARD_COMPANIES",
  "PAYMENT_EASY_PAY_PROVIDERS",
  "TOSS_VARIANT_KEY_CARD",
  "TOSS_VARIANT_KEY_EASY_PAY",
] as const;

export const REQUESTABLE_METHODS = ["CARD", "EASY_PAY"] as const;
export type RequestableMethod = (typeof REQUESTABLE_METHODS)[number];
/** Phase 1 easy-pay providers (D-011; Q-017 decided 2026-12-01: + KAKAOPAY). No other method is added. */
export const EASY_PAY_PROVIDERS = ["KAKAOPAY", "TOSSPAY", "NAVERPAY"] as const;
const VARIANT_KEY = /^[\x21-\x7e]{1,100}$/;

export interface PaymentMethodConfig {
  card: { variantKey: string; cardCompanies: readonly string[] } | null;
  easyPay: { variantKey: string; providers: readonly string[] } | null;
  /** The allow-list in force: Tx2 checks approvals against it (A-030). Disabled methods allow nothing. */
  allowList: MethodAllowList;
}

/** Development defaults (local/test + Mock only, none of the variables set). Not real Toss values. */
export const DEV_PAYMENT_METHOD_CONFIG: PaymentMethodConfig = Object.freeze({
  card: { variantKey: "mock_card_ui", cardCompanies: ["SHINHAN", "KOOKMIN", "HYUNDAI", "SAMSUNG", "BC", "LOTTE", "HANA", "WOORI", "NONGHYEOP"] },
  easyPay: { variantKey: "mock_easy_pay_ui", providers: ["KAKAOPAY", "TOSSPAY", "NAVERPAY"] },
  allowList: {
    card: true,
    cardCompanies: ["SHINHAN", "KOOKMIN", "HYUNDAI", "SAMSUNG", "BC", "LOTTE", "HANA", "WOORI", "NONGHYEOP"],
    easyPayProviders: ["KAKAOPAY", "TOSSPAY", "NAVERPAY"],
  },
}) as PaymentMethodConfig;

function list(raw: string | undefined, name: string, allowed: ReadonlySet<string>, violations: string[]): string[] {
  if (raw === undefined || raw.trim() === "") return [];
  const out: string[] = [];
  raw.split(",").forEach((part, i) => {
    const v = part.trim();
    if (v === "") violations.push(`${name} entry ${i + 1} is empty`);
    else if (!allowed.has(v)) violations.push(`${name} entry ${i + 1} is not an allowed value`);
    else if (out.includes(v)) violations.push(`${name} entry ${i + 1} is a duplicate`);
    else out.push(v);
  });
  return out;
}

function variant(raw: string | undefined, name: string, violations: string[]): string | null {
  if (raw === undefined || raw.trim() === "") return null;
  const v = raw.trim();
  if (!VARIANT_KEY.test(v)) {
    violations.push(`${name} must be 1-100 printable ASCII characters`);
    return null;
  }
  return v;
}

/** Parses and validates the five variables. Violations never echo a value. */
export function parsePaymentMethodConfig(
  env: Env,
  runtimeEnv: RuntimeEnv,
  paymentKind: "mock" | "toss",
): { config: PaymentMethodConfig; violations: string[] } {
  const anySet = PAYMENT_METHOD_VARS.some((k) => (env[k] ?? "").trim() !== "");
  if (!anySet && paymentKind === "mock" && (runtimeEnv === "local" || runtimeEnv === "test")) return { config: DEV_PAYMENT_METHOD_CONFIG, violations: [] };

  const violations: string[] = [];
  const enabled = list(env.PAYMENT_METHODS_ENABLED, "PAYMENT_METHODS_ENABLED", new Set(REQUESTABLE_METHODS), violations);
  const companies = list(env.PAYMENT_CARD_COMPANIES, "PAYMENT_CARD_COMPANIES", TOSS_CARD_COMPANIES, violations);
  const providers = list(env.PAYMENT_EASY_PAY_PROVIDERS, "PAYMENT_EASY_PAY_PROVIDERS", new Set(EASY_PAY_PROVIDERS), violations);
  const cardVariant = variant(env.TOSS_VARIANT_KEY_CARD, "TOSS_VARIANT_KEY_CARD", violations);
  const easyVariant = variant(env.TOSS_VARIANT_KEY_EASY_PAY, "TOSS_VARIANT_KEY_EASY_PAY", violations);
  if (violations.length > 0) return { config: disabled(), violations };

  const card = enabled.includes("CARD") && companies.length > 0 && cardVariant !== null ? { variantKey: cardVariant, cardCompanies: companies } : null;
  const easyPay = enabled.includes("EASY_PAY") && providers.length > 0 && easyVariant !== null ? { variantKey: easyVariant, providers } : null;
  return {
    config: {
      card,
      easyPay,
      allowList: { card: card !== null, cardCompanies: card?.cardCompanies ?? [], easyPayProviders: easyPay?.providers ?? [] },
    },
    violations: [],
  };
}

function disabled(): PaymentMethodConfig {
  return { card: null, easyPay: null, allowList: { card: false, cardCompanies: [], easyPayProviders: [] } };
}

/** The method config a request may use for `method`, or null when it is not offered right now. */
export function enabledMethod(config: PaymentMethodConfig, method: RequestableMethod): { variantKey: string } | null {
  return method === "CARD" ? config.card : config.easyPay;
}

/** GET /payment-methods body: enabled methods only, no variantKey (it travels in the checkout of a started payment). */
export function publicPaymentMethods(config: PaymentMethodConfig): { methods: ({ methodType: "CARD"; cardCompanies: string[] } | { methodType: "EASY_PAY"; easyPayProviders: string[] })[] } {
  const methods: ({ methodType: "CARD"; cardCompanies: string[] } | { methodType: "EASY_PAY"; easyPayProviders: string[] })[] = [];
  if (config.card) methods.push({ methodType: "CARD", cardCompanies: [...config.card.cardCompanies] });
  if (config.easyPay) methods.push({ methodType: "EASY_PAY", easyPayProviders: [...config.easyPay.providers] });
  return { methods };
}

/** Startup guard (instrumentation, check:config): malformed payment-method variables refuse the configuration. */
export function paymentMethodStartupViolations(env: Env, runtimeEnv: RuntimeEnv, paymentKind: "mock" | "toss"): string[] {
  return parsePaymentMethodConfig(env, runtimeEnv, paymentKind).violations;
}
