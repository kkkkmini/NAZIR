-- Additive, preserves original PG orders and every existing constraint by name.
BEGIN;
ALTER TABLE identity_subjects DROP CONSTRAINT identity_subjects_key_type_ck;
ALTER TABLE identity_subjects ADD CONSTRAINT identity_subjects_key_type_ck CHECK (subject_key_type IN ('DI','CI','PHONE','KAKAO'));
ALTER TABLE orders
 ADD COLUMN payment_mode VARCHAR(20) NOT NULL DEFAULT 'PG',
 ADD COLUMN deposit_due_at TIMESTAMPTZ(6),
 ADD COLUMN deposit_reported_at TIMESTAMPTZ(6),
 ADD CONSTRAINT orders_payment_mode_ck CHECK (payment_mode IN ('PG','MANUAL_TRANSFER')),
 ADD CONSTRAINT orders_transfer_window_ck CHECK (
 (payment_mode='PG' AND deposit_due_at IS NULL AND deposit_reported_at IS NULL)
 OR (payment_mode='MANUAL_TRANSFER' AND deposit_due_at IS NOT NULL
 AND deposit_due_at=created_at+interval '10 minutes' AND hold_expires_at=deposit_due_at+interval '10 minutes'
 AND (deposit_reported_at IS NULL OR (deposit_reported_at>=created_at AND deposit_reported_at<hold_expires_at))));
CREATE FUNCTION orders_guard_transfer_window() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.payment_mode IS DISTINCT FROM OLD.payment_mode OR
 (OLD.payment_mode='MANUAL_TRANSFER' AND (
 NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.deposit_due_at IS DISTINCT FROM OLD.deposit_due_at
 OR NEW.hold_expires_at IS DISTINCT FROM OLD.hold_expires_at
 OR (OLD.deposit_reported_at IS NOT NULL AND NEW.deposit_reported_at IS DISTINCT FROM OLD.deposit_reported_at))) THEN
 RAISE EXCEPTION 'order transfer window or mode is immutable' USING ERRCODE='restrict_violation';
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER orders_transfer_window_immutable BEFORE UPDATE ON orders FOR EACH ROW EXECUTE FUNCTION orders_guard_transfer_window();
-- Temporary fail-closed gate: no payment can be created for a transfer until verified receipt settlement is implemented.
CREATE FUNCTION payments_reject_unwired_manual_transfer() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM orders WHERE id=NEW.order_id AND payment_mode='MANUAL_TRANSFER') THEN
 RAISE EXCEPTION 'manual transfer settlement not enabled' USING ERRCODE='check_violation', CONSTRAINT='payments_manual_transfer_guard';
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER payments_manual_transfer_guard BEFORE INSERT OR UPDATE OF order_id ON payments FOR EACH ROW EXECUTE FUNCTION payments_reject_unwired_manual_transfer();
COMMIT;
