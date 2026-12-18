BEGIN;

-- Legacy orders remain NULL; no historical consent is inferred.
ALTER TABLE orders
  ADD COLUMN policy_acceptance_version varchar(64),
  ADD COLUMN policy_accepted_at timestamptz,
  ADD CONSTRAINT orders_policy_acceptance_pair_ck CHECK (
    (policy_acceptance_version IS NULL AND policy_accepted_at IS NULL)
    OR (policy_acceptance_version IS NOT NULL AND policy_accepted_at IS NOT NULL)
  );

CREATE FUNCTION reject_order_policy_acceptance_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.policy_acceptance_version IS DISTINCT FROM OLD.policy_acceptance_version
     OR NEW.policy_accepted_at IS DISTINCT FROM OLD.policy_accepted_at THEN
    RAISE EXCEPTION 'order policy acceptance is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER orders_policy_acceptance_immutable
BEFORE UPDATE OF policy_acceptance_version, policy_accepted_at ON orders
FOR EACH ROW EXECUTE FUNCTION reject_order_policy_acceptance_change();

COMMIT;
