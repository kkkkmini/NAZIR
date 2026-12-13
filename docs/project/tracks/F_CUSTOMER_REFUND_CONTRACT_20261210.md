# Customer refund coordination

## Isolated implementation

- Apply migration `20261213200000_customer_refund_release` to the verified isolated manual-transfer test database before deploying this code. Explicitly set `NAZIR_CUSTOMER_REFUND_ENABLED=true` for that Preview branch to expose the customer feature.
- The owner can request a signed, short-lived quote and cancel selected issued tickets. The sole enabled policy is the bound Phase 1 full refund. Cancellation releases saleable seats and quota atomically, voids tickets and reserves a refund obligation. Closed inventory stays blocked. Money is recorded as refunded only after outgoing evidence is verified.
- The account destination is encrypted with the versioned PII keyring, excluded from customer history and mirrors, and cleared on verified completion. A payout operator needs the existing TOTP-backed PII and refund permissions to see it after claiming the request. Email OTP does not grant destination access.

## Original design contract

Approved UX: customer authenticated booking detail -> select unused tickets -> optional reason / detail -> bank, account, holder -> server quote (original actual paid amount, fee rate and amount, net refund) -> explicit irreversible cancellation confirmation -> status. Normal cancellation atomically voids selected tickets and returns their seats; independent payable refund obligation remains. No restore/withdraw after cancellation. Admin can register verified phone/SNS requests through same service; manual bank payout, evidence, duplicate prevention, no bank API. 3 business day target, subject to applicable legal deadline. Organizer cancellation separate (full refund and applicable additional compensation).

Canonical internal tariff: C_POLICY_CHANGE_20261201 §3.2: KST calendar days D>=15 0%, D14–10 10%, D9–7 20%, D6–3 40%, D2 60%, D1 80%, D0 ordinary unavailable. This is **not authorized for charging or public disclosure** until legal/seller approval and policy-version binding; existing full-price eligible pre-start fallback remains. Do not invent fees or imply cancellation at zero. Fee calculator uses real paid line amount, never current face price or client math.

Proposed endpoints (not available yet; do not call live):
- POST /api/v1/orders/{orderId}/refund-quote {orderItemIds} -> eligible, per-item original paid / fee rate / fee amount / refund, totals, policyVersion, quote expiry, serverNow. No sensitive fields.
- POST /api/v1/orders/{orderId}/refund-request {orderItemIds, quoteToken, reasonCode, reasonDetail?, bankCode, accountNumber, accountHolder} with authenticated Kakao order ownership, CSRF and idempotency. Server rechecks quote under order/quota/payment/ticket/seat locks, rejects stale terms; atomic cancellation and ledger liability. No duplicate financial obligation. Reason optional / no denial for lack of explanation. Never log raw account, names, or free text. Encrypt at rest, access by authorized payout operator only, audit reveal, no Sheets.
- GET /api/v1/orders/{orderId}/refunds -> own refund statuses, canceled seat labels, retained valid tickets, financial summary, masked destination, request/deadline/settled timestamp. Customer UI must not infer payout from seat cancellation.

Implementation blockers: schema and migrations separating cancellation from payout, historic/used ticket constraints, refund ledger/idempotency invariants, privacy and key lifecycle, secure account destination changes, business-day policy, validated effective tariff, replay/concurrent claim/seat resale tests, actual customer API contracts. Existing test-only manual refund intentionally still releases to BLOCKED only after verified outgoing evidence. Do not rebrand it as immediate seat release or live customer refund. Customer session may design UI with mock data, but do not create competing API or migration.
