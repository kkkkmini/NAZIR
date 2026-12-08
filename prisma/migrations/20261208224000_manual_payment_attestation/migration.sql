-- Human confirmation is not bank evidence. Never invent transaction references or observed timestamps.
BEGIN;
CREATE TABLE manual_payment_attestations (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 order_id UUID NOT NULL UNIQUE REFERENCES orders(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 account_alias VARCHAR(40) NOT NULL CHECK(account_alias ~ '^[A-Za-z0-9_-]{1,40}$'),
 amount BIGINT NOT NULL CHECK(amount>0),
 approved_by_admin_id UUID NOT NULL REFERENCES admins(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 approved_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 assertion VARCHAR(40) NOT NULL CHECK(assertion='MATCHED_TIMELY_UNUSED_DEPOSIT')
);
CREATE TRIGGER manual_attestations_no_update BEFORE UPDATE ON manual_payment_attestations FOR EACH ROW EXECUTE FUNCTION ledger_reject_update();
CREATE TRIGGER manual_attestations_no_delete BEFORE DELETE ON manual_payment_attestations FOR EACH ROW EXECUTE FUNCTION ledger_reject_delete();
ALTER TABLE payments ADD COLUMN manual_attestation_id UUID,
 ADD CONSTRAINT payments_manual_attestation_uq UNIQUE(manual_attestation_id),
 ADD CONSTRAINT payments_manual_attestation_fk FOREIGN KEY(manual_attestation_id) REFERENCES manual_payment_attestations(id) ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE payments DROP CONSTRAINT payments_bank_evidence_ck;
ALTER TABLE payments ADD CONSTRAINT payments_bank_evidence_ck CHECK(
 (provider='MANUAL_TRANSFER' AND ((bank_receipt_id IS NOT NULL AND manual_attestation_id IS NULL) OR (bank_receipt_id IS NULL AND manual_attestation_id IS NOT NULL))
 AND method_type='BANK_TRANSFER' AND requested_method_type='BANK_TRANSFER'
 AND status='SUCCEEDED' AND role IS NOT DISTINCT FROM 'PRIMARY' AND return_nonce_hash IS NULL AND pg_transaction_id IS NULL AND provider_payment_id IS NULL
 AND method_policy_snapshot IS NULL AND provider_method_raw IS NULL AND easy_pay_provider IS NULL AND card_company IS NULL)
 OR (provider<>'MANUAL_TRANSFER' AND bank_receipt_id IS NULL AND manual_attestation_id IS NULL AND method_type<>'BANK_TRANSFER' AND requested_method_type<>'BANK_TRANSFER' AND return_nonce_hash IS NOT NULL)
);
CREATE OR REPLACE FUNCTION payments_reject_unwired_manual_transfer() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o record; r record; a record;
BEGIN
 SELECT payment_mode,total_amount,created_at,deposit_due_at,status,deposit_reported_at,hold_expires_at INTO o FROM orders WHERE id=NEW.order_id;
 IF o.payment_mode='MANUAL_TRANSFER' THEN
  IF NEW.provider<>'MANUAL_TRANSFER' THEN
   RAISE EXCEPTION 'manual order requires manual payment' USING ERRCODE='check_violation',CONSTRAINT='payments_manual_transfer_guard';
  END IF;
  IF NEW.manual_attestation_id IS NOT NULL THEN
   SELECT order_id,amount,approved_at,assertion INTO a FROM manual_payment_attestations WHERE id=NEW.manual_attestation_id;
   IF NOT FOUND OR a.order_id IS DISTINCT FROM NEW.order_id OR a.amount IS DISTINCT FROM o.total_amount OR NEW.approved_amount IS DISTINCT FROM a.amount
    OR NEW.approved_at IS DISTINCT FROM a.approved_at OR a.approved_at<o.created_at OR a.approved_at>clock_timestamp()
    OR a.assertion<>'MATCHED_TIMELY_UNUSED_DEPOSIT'
    OR (TG_OP='INSERT' AND (o.status<>'PENDING' OR (o.deposit_reported_at IS NULL AND a.approved_at>=o.hold_expires_at))) THEN
    RAISE EXCEPTION 'manual payment requires bound human attestation' USING ERRCODE='check_violation',CONSTRAINT='payments_manual_transfer_guard';
   END IF;
  ELSE
   SELECT amount,received_at INTO r FROM bank_receipts WHERE id=NEW.bank_receipt_id;
   IF NOT FOUND OR NEW.approved_amount IS DISTINCT FROM r.amount OR NEW.approved_at IS DISTINCT FROM r.received_at OR r.amount IS DISTINCT FROM o.total_amount OR r.received_at<o.created_at OR r.received_at>=o.deposit_due_at THEN
    RAISE EXCEPTION 'manual transfer payment requires matching timely bank evidence' USING ERRCODE='check_violation',CONSTRAINT='payments_manual_transfer_guard';
   END IF;
  END IF;
 ELSIF NEW.provider='MANUAL_TRANSFER' THEN
  RAISE EXCEPTION 'bank evidence cannot settle PG order' USING ERRCODE='check_violation',CONSTRAINT='payments_manual_transfer_guard';
 END IF;
 RETURN NEW;
END; $$;
CREATE OR REPLACE FUNCTION payments_guard_bank_binding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.bank_receipt_id IS DISTINCT FROM OLD.bank_receipt_id OR NEW.manual_attestation_id IS DISTINCT FROM OLD.manual_attestation_id OR (NEW.provider IS DISTINCT FROM OLD.provider AND (NEW.provider='MANUAL_TRANSFER' OR OLD.provider='MANUAL_TRANSFER')) THEN
  RAISE EXCEPTION 'manual payment evidence binding is immutable' USING ERRCODE='restrict_violation';
 END IF;
 RETURN NEW;
END; $$;
COMMIT;
