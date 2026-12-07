-- Bank receipt ledger and evidence-specific settlement gate. Existing PG constraints retained.
BEGIN;
CREATE TABLE bank_receipts (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 account_alias VARCHAR(40) NOT NULL,
 reference_hash VARCHAR(64) NOT NULL,
 amount BIGINT NOT NULL,
 received_at TIMESTAMPTZ(6) NOT NULL,
 verified_by_admin_id UUID NOT NULL,
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 CONSTRAINT bank_receipts_reference_uq UNIQUE(account_alias,reference_hash),
 CONSTRAINT bank_receipts_admin_fk FOREIGN KEY(verified_by_admin_id) REFERENCES admins(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 CONSTRAINT bank_receipts_amount_ck CHECK(amount>0),
 CONSTRAINT bank_receipts_reference_ck CHECK(account_alias ~ '^[A-Za-z0-9_-]{1,40}$' AND reference_hash ~ '^[0-9a-f]{64}$'),
 CONSTRAINT bank_receipts_time_ck CHECK(received_at<=created_at)
);
CREATE TRIGGER bank_receipts_no_update BEFORE UPDATE ON bank_receipts FOR EACH ROW EXECUTE FUNCTION ledger_reject_update();
CREATE TRIGGER bank_receipts_no_delete BEFORE DELETE ON bank_receipts FOR EACH ROW EXECUTE FUNCTION ledger_reject_delete();
ALTER TABLE payments ADD COLUMN bank_receipt_id UUID,
 ALTER COLUMN return_nonce_hash DROP NOT NULL,
 ADD CONSTRAINT payments_bank_receipt_uq UNIQUE(bank_receipt_id),
 ADD CONSTRAINT payments_bank_receipt_fk FOREIGN KEY(bank_receipt_id) REFERENCES bank_receipts(id) ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE payments DROP CONSTRAINT payments_method_type_ck;
ALTER TABLE payments ADD CONSTRAINT payments_method_type_ck CHECK(method_type IN ('CARD','EASY_PAY','OTHER','BANK_TRANSFER'));
ALTER TABLE payments DROP CONSTRAINT payments_requested_method_type_ck;
ALTER TABLE payments ADD CONSTRAINT payments_requested_method_type_ck CHECK(requested_method_type IN ('CARD','EASY_PAY','BANK_TRANSFER'));
ALTER TABLE payments ADD CONSTRAINT payments_bank_evidence_ck CHECK(
 (provider='MANUAL_TRANSFER' AND bank_receipt_id IS NOT NULL AND method_type='BANK_TRANSFER' AND requested_method_type='BANK_TRANSFER'
 AND status='SUCCEEDED' AND role IS NOT DISTINCT FROM 'PRIMARY' AND return_nonce_hash IS NULL AND pg_transaction_id IS NULL AND provider_payment_id IS NULL
 AND method_policy_snapshot IS NULL AND provider_method_raw IS NULL AND easy_pay_provider IS NULL AND card_company IS NULL)
 OR (provider<>'MANUAL_TRANSFER' AND bank_receipt_id IS NULL AND method_type<>'BANK_TRANSFER' AND requested_method_type<>'BANK_TRANSFER' AND return_nonce_hash IS NOT NULL)
);
-- Replace only the temporary guard body, preserving trigger and pre-existing PG constraints.
CREATE OR REPLACE FUNCTION payments_reject_unwired_manual_transfer() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o record; r record;
BEGIN
 SELECT payment_mode,total_amount,created_at,deposit_due_at INTO o FROM orders WHERE id=NEW.order_id;
 IF o.payment_mode='MANUAL_TRANSFER' THEN
  SELECT amount,received_at INTO r FROM bank_receipts WHERE id=NEW.bank_receipt_id;
  IF NEW.provider<>'MANUAL_TRANSFER' OR NOT FOUND OR NEW.approved_amount IS DISTINCT FROM r.amount
   OR NEW.approved_at IS DISTINCT FROM r.received_at OR r.amount IS DISTINCT FROM o.total_amount
   OR r.received_at<o.created_at OR r.received_at>=o.deposit_due_at THEN
   RAISE EXCEPTION 'manual transfer payment requires matching timely bank evidence' USING ERRCODE='check_violation',CONSTRAINT='payments_manual_transfer_guard';
  END IF;
 ELSIF NEW.provider='MANUAL_TRANSFER' THEN
  RAISE EXCEPTION 'bank evidence cannot settle PG order' USING ERRCODE='check_violation',CONSTRAINT='payments_manual_transfer_guard';
 END IF;
 RETURN NEW;
END; $$;
CREATE FUNCTION payments_guard_bank_binding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.bank_receipt_id IS DISTINCT FROM OLD.bank_receipt_id OR (NEW.provider IS DISTINCT FROM OLD.provider AND (NEW.provider='MANUAL_TRANSFER' OR OLD.provider='MANUAL_TRANSFER')) THEN
  RAISE EXCEPTION 'bank receipt binding is immutable' USING ERRCODE='restrict_violation';
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER payments_bank_receipt_no_change BEFORE UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION payments_guard_bank_binding();
COMMIT;
