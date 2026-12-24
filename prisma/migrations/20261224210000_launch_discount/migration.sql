BEGIN;
ALTER TABLE orders ADD COLUMN discount_kind varchar(24);
ALTER TABLE orders ADD CONSTRAINT orders_discount_kind_ck CHECK (discount_kind IS NULL OR (payment_mode = 'MANUAL_TRANSFER' AND discount_kind IN ('NONE','EARLY_BIRD','GROUP','HANDONG','NAME_NA','PARTNER_CHURCH')));
COMMIT;
