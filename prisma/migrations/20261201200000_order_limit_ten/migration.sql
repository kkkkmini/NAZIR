-- D-006 superseding scope: max 10 per order, no cumulative cap.
-- Retain old quota snapshot for historical evidence; new rows have NULL legacy seat_limit.
BEGIN;
ALTER TABLE show_sessions DROP CONSTRAINT show_sessions_max_seats_per_identity_ck;
ALTER TABLE show_sessions RENAME COLUMN max_seats_per_identity TO max_seats_per_order;
UPDATE show_sessions SET max_seats_per_order=10;
ALTER TABLE show_sessions ALTER COLUMN max_seats_per_order SET DEFAULT 10;
ALTER TABLE show_sessions ADD CONSTRAINT show_sessions_max_seats_per_order_ck CHECK (max_seats_per_order=10);
ALTER TABLE purchase_quotas DROP CONSTRAINT purchase_quotas_counted_seats_ck;
ALTER TABLE purchase_quotas ALTER COLUMN counted_seats TYPE integer;
ALTER TABLE purchase_quotas ALTER COLUMN seat_limit DROP NOT NULL;
ALTER TABLE purchase_quotas ADD CONSTRAINT purchase_quotas_counted_seats_ck CHECK (counted_seats>=0);
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM order_items GROUP BY order_id HAVING count(*)>10) THEN
    RAISE EXCEPTION 'existing order exceeds new per-order limit';
  END IF;
END $$;
-- The immutable item ledger cannot exceed ten even through a non-API insert.
-- Application creation already serializes on quota/order; this also serializes
-- competing item inserts on the same order without changing seat or money state.
CREATE FUNCTION order_items_check_order_limit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM orders WHERE id=NEW.order_id FOR NO KEY UPDATE;
  IF (SELECT count(*) FROM order_items WHERE order_id=NEW.order_id)>=10 THEN
    RAISE EXCEPTION 'order may contain at most ten seats' USING ERRCODE='23514', CONSTRAINT='order_items_per_order_limit_ck';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER order_items_per_order_limit BEFORE INSERT ON order_items FOR EACH ROW EXECUTE FUNCTION order_items_check_order_limit();
COMMIT;
