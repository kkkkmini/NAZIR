-- Step 6 unit 3d (user decision 2026-11-29; DECISIONS A-042 ④, DATABASE.md §10.1 / §19.22).
-- Adds the review case type MERCHANT_ID_MISMATCH: a real provider approval whose reported merchant id (Toss mId) is
-- present but not in the environment's allowlist (TOSS_EXPECTED_MIDS). The approval is recorded as SUCCEEDED / EXCESS
-- (never PRIMARY); rows are written with severity CRITICAL, status OPEN, dedupe_key payment:<paymentId>.
-- Raw SQL only (A-019): the constraint keeps its name; the list only grows, so no existing row can violate it.
BEGIN;

ALTER TABLE "review_cases" DROP CONSTRAINT "review_cases_case_type_ck";

ALTER TABLE "review_cases"
  ADD CONSTRAINT "review_cases_case_type_ck"
  CHECK ("case_type" IN (
    'PAYMENT_UNKNOWN_PROLONGED', 'EXCESS_PAYMENT', 'AMOUNT_MISMATCH', 'DISALLOWED_METHOD',
    'UNFULFILLABLE_APPROVAL', 'REFUND_VERIFICATION_PENDING', 'REFUND_UNRECORDED', 'REFUND_MISMATCH',
    'WEBHOOK_UNMATCHED', 'WEBHOOK_FAILED', 'QUOTA_MISMATCH', 'SEAT_OWNERSHIP_MISMATCH', 'OUTBOX_DEAD',
    'APPROVAL_EVIDENCE_INCOMPLETE', 'MERCHANT_ID_MISMATCH'
  ));

COMMIT;
