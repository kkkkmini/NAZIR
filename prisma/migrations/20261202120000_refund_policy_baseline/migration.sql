BEGIN;
-- Internal policy binding, NOT evidence of customer disclosure or authorization to collect fees.
-- Preserve historical NULL as unknown. A future legally approved version needs a separate migration.
ALTER TABLE orders ADD COLUMN refund_policy_version varchar(64);
ALTER TABLE orders ADD CONSTRAINT orders_refund_policy_version_ck CHECK (refund_policy_version IS NULL OR refund_policy_version='E005_PHASE1_FULL_REFUND_V1');
CREATE FUNCTION orders_reject_refund_policy_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.refund_policy_version IS DISTINCT FROM OLD.refund_policy_version THEN
    RAISE EXCEPTION 'refund policy binding is immutable' USING ERRCODE='23001',CONSTRAINT='orders_refund_policy_version_immutable';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER orders_refund_policy_version_no_change BEFORE UPDATE ON orders FOR EACH ROW EXECUTE FUNCTION orders_reject_refund_policy_change();
COMMIT;
