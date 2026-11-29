-- Step 6 unit 3c (H3, user decision 2026-11-28; DECISIONS, DATABASE.md §10.1 / §19.20).
-- Adds the review case type APPROVAL_EVIDENCE_INCOMPLETE: a real provider approval whose evidence is missing,
-- unmappable or cannot be recorded (no approvedAt, no PG transaction id, no merchant id, unmapped method, ...).
-- Rows are written with severity CRITICAL, status OPEN, dedupe_key payment:<paymentId> (application rule).
-- Raw SQL only: CHECK constraints are not represented in schema.prisma (A-019), so the Prisma schema is unchanged
-- apart from its comment. The constraint keeps its name; the list only grows, so no existing row can violate it.
BEGIN;

ALTER TABLE "review_cases" DROP CONSTRAINT "review_cases_case_type_ck";

ALTER TABLE "review_cases"
  ADD CONSTRAINT "review_cases_case_type_ck"
  CHECK ("case_type" IN (
    'PAYMENT_UNKNOWN_PROLONGED', 'EXCESS_PAYMENT', 'AMOUNT_MISMATCH', 'DISALLOWED_METHOD',
    'UNFULFILLABLE_APPROVAL', 'REFUND_VERIFICATION_PENDING', 'REFUND_UNRECORDED', 'REFUND_MISMATCH',
    'WEBHOOK_UNMATCHED', 'WEBHOOK_FAILED', 'QUOTA_MISMATCH', 'SEAT_OWNERSHIP_MISMATCH', 'OUTBOX_DEAD',
    'APPROVAL_EVIDENCE_INCOMPLETE'
  ));

COMMIT;
