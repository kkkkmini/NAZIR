/**
 * Payment method policy (Step 6 unit 4; D-011, D-012, A-030, user decision 2026-11-29). ONE configuration
 * (`RuntimeConfig.payment.methods`) feeds both what the audience is told (GET /payment-methods, the checkout page) and
 * what an approval may be (`ApprovalPolicy.allowList` used by Tx2), so the two can never disagree.
 *
 * Method choice happens in the Toss payment window (결제창형, D-010): NAZIR shows no method picker. The window reports
 * the buyer's choice in its `paymentRequest` event; the payment start API records it as the attempt's requested method
 * (A-039) and refuses anything outside this allowlist. Which methods Toss actually exposes depends on the contract and
 * the Toss admin "결제 UI" (variantKey) — that activation is NOT verified here (`providerActivation: "UNVERIFIED"`).
 */
import { PHASE1_PAYMENT_METHODS, type PaymentMethodId, type PaymentMethodsConfig, type RuntimeConfig } from "../config/runtime-config";
import { MOCK_MERCHANT_ID } from "./providers/mock";
import type { ApprovalPolicy, MethodAllowList } from "./state-machine";

export interface PublicPaymentMethod {
  id: PaymentMethodId;
  methodType: "CARD" | "EASY_PAY";
  /** NAZIR / Toss easy-pay code (D-011). */
  easyPayProvider?: Exclude<PaymentMethodId, "CARD">;
  label: string;
  /** CARD only: the approved issuers (D-012), normalised codes. */
  cardCompanies?: string[];
}

export interface PaymentMethodsView {
  /** Where the buyer chooses the method: always the provider's window (no picker in NAZIR). */
  selection: "PROVIDER_WINDOW";
  /** Whether the provider actually exposes each method has not been verified against the contract / admin settings. */
  providerActivation: "UNVERIFIED";
  methods: PublicPaymentMethod[];
}

const LABEL: Record<PaymentMethodId, string> = { CARD: "신용·체크카드", TOSSPAY: "토스페이", NAVERPAY: "네이버페이", KAKAOPAY: "카카오페이" };

export function publicPaymentMethods(cfg: PaymentMethodsConfig): PaymentMethodsView {
  return {
    selection: "PROVIDER_WINDOW",
    providerActivation: "UNVERIFIED",
    methods: cfg.enabled.map((id) =>
      id === "CARD"
        ? { id, methodType: "CARD" as const, label: LABEL[id], cardCompanies: [...cfg.cardCompanies] }
        : { id, methodType: "EASY_PAY" as const, easyPayProvider: id, label: LABEL[id] },
    ),
  };
}

export function approvalAllowList(cfg: PaymentMethodsConfig): MethodAllowList {
  return {
    card: cfg.enabled.includes("CARD"),
    cardCompanies: [...cfg.cardCompanies],
    easyPayProviders: cfg.enabled.filter((m) => m !== "CARD"),
  };
}

/** The ApprovalPolicy Tx2 uses, from the same configuration. Mock: its own (non-production) merchant id. */
export function approvalPolicyFor(rc: Pick<RuntimeConfig, "payment">): ApprovalPolicy {
  return {
    allowList: approvalAllowList(rc.payment.methods),
    expectedMerchantIds: rc.payment.kind === "toss" ? (rc.payment.toss?.expectedMerchantIds ?? []) : rc.payment.kind==="mock"?[MOCK_MERCHANT_ID]:[],
  };
}

export type RequestedMethod = { methodType: "CARD" } | { methodType: "EASY_PAY"; easyPayProvider: Exclude<PaymentMethodId, "CARD"> };

/** The method a start request names, checked against the Phase 1 vocabulary and the server allowlist. */
export function checkRequestedMethod(m: RequestedMethod, cfg: PaymentMethodsConfig): "OK" | "NOT_ALLOWED" | "UNAVAILABLE" {
  const id: string = m.methodType === "CARD" ? "CARD" : m.easyPayProvider;
  if (!(PHASE1_PAYMENT_METHODS as readonly string[]).includes(id)) return "NOT_ALLOWED";
  return cfg.enabled.includes(id as PaymentMethodId) ? "OK" : "UNAVAILABLE";
}
