BEGIN;
-- Field allocations are an additive reservation on the existing physical seat.
-- Never create synthetic online orders, identities or payment-provider receipts.
ALTER TABLE session_seats
 ADD COLUMN field_kind varchar(20),
 ADD COLUMN field_group_id uuid,
 ADD COLUMN field_name_encrypted text,
 ADD COLUMN field_phone_encrypted text,
 ADD COLUMN field_memo_encrypted text,
 ADD COLUMN field_amount bigint,
 ADD COLUMN field_created_at timestamptz,
 ADD COLUMN field_admin_id uuid,
 ADD COLUMN field_admitted_at timestamptz,
 ADD CONSTRAINT session_seats_field_admin_fk FOREIGN KEY (field_admin_id) REFERENCES admins(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 ADD CONSTRAINT session_seats_field_allocation_ck CHECK (
   (field_kind IS NULL AND field_group_id IS NULL AND field_name_encrypted IS NULL AND field_phone_encrypted IS NULL
    AND field_memo_encrypted IS NULL AND field_amount IS NULL AND field_created_at IS NULL AND field_admin_id IS NULL AND field_admitted_at IS NULL)
   OR
   (field_kind IS NOT NULL AND field_kind IN ('INVITATION','WALK_IN') AND status='BLOCKED' AND sold_order_item_id IS NULL
    AND field_group_id IS NOT NULL AND field_name_encrypted IS NOT NULL AND field_amount IS NOT NULL
    AND field_created_at IS NOT NULL AND field_admin_id IS NOT NULL
    AND ((field_kind='INVITATION' AND field_amount=0) OR (field_kind='WALK_IN' AND field_amount=price AND field_amount>0)))
 );
CREATE INDEX session_seats_field_group_idx ON session_seats(field_group_id);
COMMIT;
