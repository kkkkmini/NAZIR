/**
 * Toss payment window `paymentRequest` → NAZIR payment start body (Step 6 unit 4, user decision 2026-11-29: map
 * conservatively, refuse anything unknown). Pure, no I/O. The server re-checks the request against its allowlist and
 * Tx2 re-validates the APPROVED method; this only stops an obviously disallowed choice before an attempt is created.
 *
 * SDK 2.10.0 (`WidgetSelectedPaymentMethod`): easy pay and app cards are reported as `method: "CARD"`; the easy-pay
 * company is `card.easyPay` (English code, e.g. "TOSSPAY"), the issuer `card.cardCompany`. Any other `method`
 * (TRANSFER, VIRTUAL_ACCOUNT, MOBILE_PHONE, FOREIGN_EASY_PAY, BRANDPAY, KEYIN, CUSTOM, gift certificates …) is refused.
 */
export type StartMethodBody = { methodType: "CARD" } | { methodType: "EASY_PAY"; easyPayProvider: "TOSSPAY" | "NAVERPAY" | "KAKAOPAY" };

export type AllowedMethods = { ids: readonly string[]; cardCompanies: readonly string[] };

export type MethodMapping = { ok: true; body: StartMethodBody } | { ok: false; reason: "UNSUPPORTED" | "NOT_ALLOWED" | "CARD_COMPANY_NOT_ALLOWED" };

export function mapTossPaymentMethod(paymentMethod: unknown, allowed: AllowedMethods): MethodMapping {
  if (typeof paymentMethod !== "object" || paymentMethod === null) return { ok: false, reason: "UNSUPPORTED" };
  const pm = paymentMethod as { method?: unknown; card?: unknown };
  if (pm.method !== "CARD") return { ok: false, reason: "UNSUPPORTED" };
  const card = (typeof pm.card === "object" && pm.card !== null ? pm.card : {}) as { easyPay?: unknown; cardCompany?: unknown };
  if (card.easyPay !== undefined && card.easyPay !== null) {
    if (card.easyPay !== "TOSSPAY" && card.easyPay !== "NAVERPAY" && card.easyPay !== "KAKAOPAY") return { ok: false, reason: "UNSUPPORTED" };
    if (!allowed.ids.includes(card.easyPay)) return { ok: false, reason: "NOT_ALLOWED" };
    return { ok: true, body: { methodType: "EASY_PAY", easyPayProvider: card.easyPay } };
  }
  if (!allowed.ids.includes("CARD")) return { ok: false, reason: "NOT_ALLOWED" };
  if (card.cardCompany !== undefined && card.cardCompany !== null) {
    if (typeof card.cardCompany !== "string" || !allowed.cardCompanies.includes(card.cardCompany)) return { ok: false, reason: "CARD_COMPANY_NOT_ALLOWED" };
  }
  return { ok: true, body: { methodType: "CARD" } };
}
