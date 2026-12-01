-- Step 6 1차-A, A-030 / A-058 (user decision 2026-11-29): each payment attempt keeps the payment-method allow-list that
-- was in force when it was STARTED, and Tx2 judges the approval against that snapshot — never the current setting.
--
-- Shape (version 1, application rule and DB CHECK):
--   {"v": 1, "card": <boolean>, "cardCompanies": [<string>, ...], "easyPayProviders": [<string>, ...]}
--   exactly these four keys; the value lists are validated against the code vocabularies by the application
--   (src/server/payments/policy-snapshot.ts) before the INSERT.
-- NULL = no snapshot. Rows that exist before this migration stay NULL: their past policy is unknown and is NOT
-- backfilled. Tx2 treats a NULL / unreadable snapshot as "nothing allowed" (fail-closed → EXCESS + REVIEW_REQUIRED +
-- DISALLOWED_METHOD case), never as the current configuration.
-- Immutability: once written (and also while NULL), the value can never change — trigger below, SQLSTATE 23001, like
-- requested_method_type (A-039). Only the INSERT of the attempt sets it.
BEGIN;

ALTER TABLE "payments" ADD COLUMN "method_policy_snapshot" JSONB;

ALTER TABLE "payments"
  ADD CONSTRAINT "payments_method_policy_snapshot_ck"
  CHECK (
    "method_policy_snapshot" IS NULL OR COALESCE(
      jsonb_typeof("method_policy_snapshot") = 'object'
      AND ("method_policy_snapshot" - ARRAY['v', 'card', 'cardCompanies', 'easyPayProviders']) = '{}'::jsonb
      AND "method_policy_snapshot" ->> 'v' = '1'
      AND jsonb_typeof("method_policy_snapshot" -> 'v') = 'number'
      AND jsonb_typeof("method_policy_snapshot" -> 'card') = 'boolean'
      AND jsonb_typeof("method_policy_snapshot" -> 'cardCompanies') = 'array'
      AND jsonb_typeof("method_policy_snapshot" -> 'easyPayProviders') = 'array',
      false -- a missing key or a non-object makes the expressions NULL: a NULL CHECK would pass, so treat it as false
    )
  );

CREATE FUNCTION "payments_reject_method_policy_snapshot_change"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'payments.method_policy_snapshot is immutable (id=%)', OLD."id"
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER "payments_method_policy_snapshot_no_change"
  BEFORE UPDATE OF "method_policy_snapshot" ON "payments"
  FOR EACH ROW
  WHEN (OLD."method_policy_snapshot" IS DISTINCT FROM NEW."method_policy_snapshot")
  EXECUTE FUNCTION "payments_reject_method_policy_snapshot_change"();

COMMIT;
