-- Controlled exception to order item immutability: only an audited seat reassignment.
-- No backfill, deletion or financial change. Existing item IDs and refund references remain intact.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE order_items ADD COLUMN original_seat_label text;
ALTER TABLE seat_holds DROP CONSTRAINT seat_holds_item_order_seat_fk;
ALTER TABLE seat_holds ADD CONSTRAINT seat_holds_item_order_seat_fk
  FOREIGN KEY (order_item_id, order_id, session_seat_id) REFERENCES order_items(id, order_id, session_seat_id)
  ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE tickets DROP CONSTRAINT tickets_item_seat_fk;
ALTER TABLE tickets ADD CONSTRAINT tickets_item_seat_fk
  FOREIGN KEY (order_item_id, session_seat_id) REFERENCES order_items(id, session_seat_id)
  ON UPDATE CASCADE ON DELETE RESTRICT;

CREATE OR REPLACE FUNCTION order_items_reject_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.session_seat_id <> OLD.session_seat_id
      AND NEW.id = OLD.id AND NEW.order_id = OLD.order_id
      AND NEW.show_session_id = OLD.show_session_id AND NEW.price = OLD.price
      AND NEW.created_at = OLD.created_at
      AND NEW.original_seat_label IS NOT DISTINCT FROM COALESCE(OLD.original_seat_label,
        (SELECT COALESCE(s.seat_label,s.svg_seat_id) FROM session_seats ss JOIN seats s ON s.id=ss.seat_id WHERE ss.id=OLD.session_seat_id))
      AND EXISTS (SELECT 1 FROM orders o WHERE o.id=OLD.order_id AND o.status='PAID')
      AND EXISTS (SELECT 1 FROM tickets t WHERE t.order_item_id=OLD.id AND t.status='ISSUED')
      AND EXISTS (SELECT 1 FROM seat_holds h WHERE h.order_item_id=OLD.id AND h.status='CONVERTED')
      AND NOT EXISTS (SELECT 1 FROM refund_items ri WHERE ri.order_item_id=OLD.id)
      AND EXISTS (SELECT 1 FROM session_seats a JOIN session_seats b ON b.id=NEW.session_seat_id
        WHERE a.id=OLD.session_seat_id AND a.status='AVAILABLE' AND b.status='AVAILABLE'
          AND a.show_session_id=b.show_session_id AND a.price=b.price)
      AND NOT EXISTS (SELECT 1 FROM seat_holds h WHERE h.session_seat_id=NEW.session_seat_id AND h.status IN ('ACTIVE','CONFIRMING'))
      AND EXISTS (SELECT 1 FROM admin_audit_logs l WHERE l.action='SEAT_MOVE' AND l.target_type='ORDER'
        AND l.target_id=OLD.order_id AND l.admin_id IS NOT NULL AND l.created_at=transaction_timestamp()
        AND l.before_data->>'itemId'=OLD.id::text AND l.before_data->>'seatId'=OLD.session_seat_id::text
        AND l.after_data->>'seatId'=NEW.session_seat_id::text)
    THEN RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'order_items rows are immutable: % rejected (id=%)', TG_OP, OLD.id
    USING ERRCODE = 'restrict_violation',
          HINT = 'Only audited paid-seat reassignment is allowed.';
END;
$$;

-- The item, converted hold, issued ticket and sale owner must agree when the transaction commits.
CREATE FUNCTION order_items_check_seat_move() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM order_items i JOIN session_seats s ON s.id=i.session_seat_id
    JOIN tickets t ON t.order_item_id=i.id AND t.session_seat_id=s.id
    JOIN seat_holds h ON h.order_item_id=i.id AND h.session_seat_id=s.id
    WHERE i.id=NEW.id AND s.status='SOLD' AND s.sold_order_item_id=i.id
      AND t.status='ISSUED' AND h.status='CONVERTED'
  ) THEN
    RAISE EXCEPTION 'seat move must finish with a sold seat, converted hold and issued ticket'
      USING ERRCODE='check_violation';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER order_items_seat_move_guard
  AFTER UPDATE OF session_seat_id ON order_items DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (OLD.session_seat_id IS DISTINCT FROM NEW.session_seat_id)
  EXECUTE FUNCTION order_items_check_seat_move();

-- Owner-only migrations may run on local/CI where the production runtime role does not exist.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='nazir_runtime') THEN
    GRANT UPDATE (session_seat_id, original_seat_label) ON order_items TO nazir_runtime;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='nazir_backup_reader') THEN
    GRANT SELECT (original_seat_label) ON order_items TO nazir_backup_reader;
  END IF;
END $$;
COMMIT;
