# Graduated refund preparation (2026-12-21)
 
This change implements internal KST tariff arithmetic and routes live full refunds through a shared calculator, exposes the current fee and gross/net totals in customer confirmation/receipt and derives administrator payout breakdown from immutable refunded line prices and amounts. It does not publish or activate the draft tariff. No live database migration or payment transfer is included.

The active policy remains E005_PHASE1_FULL_REFUND_V1. Existing orders are immutable under the current schema. The candidate preview cannot be selected by HTTP, environment configuration or order creation. Same-day 100% draft deduction is a separate review result, never a zero-value payment.

Remaining before graduated fees may be activated:
- Seller/legal approval, actual final public terms, effective date, business-day/withdrawal rules, organizer and other exception paths, evidence of contract delivery, and a prospective immutable policy binding. Preserve prior promises. Unknown evidence => no fee.
- New schema and version allowing only prospectively bound orders; persist quote/tariff/receipt/exception evidence and per-seat gross, fee, net. Sign actual per-seat net and fee and re-evaluate on the DB decision clock; require explicit re-confirmation if different. No retroactivity.
- Modify request and settlement guards only when durable approved evidence is present; retain full-price invariants for all existing/PG/test paths. Distinguish canceled-seat terminal state from cash-refunded terminal state where fees remain, and reconcile outbox, administration, reporting and ledger. Resolve zero-refund surrender semantics separately.
- Verify partial-seat and partial-money concurrency, retry, expiry, statutory overrides, reconciliation and real isolated DB contracts before production charging.


## 2026-12-24 — approved replacement tariff and customer UX
The previously proposed enhanced schedule has been superseded by the user-approved performance-industry standard ceiling: D>=10 0%, D9–7 10%, D6–3 20%, D2–1 30%, D0 before start 90%. Public table is explicitly marked not yet effective. The current full-refund promise and live settlement remain unchanged; no fees are charged without the prospective contract/version and accounting work above. The calculator and public table share one source. Preserve favorable statutory/contract exceptions.
Customer booking list/detail expose cancellation for eligible upcoming manual-transfer orders when customer refunds are enabled; the API remains authoritative. Booking and refund forms add warnings and explicit re-confirmation of unverified contact/account information. No new personal data is collected.
