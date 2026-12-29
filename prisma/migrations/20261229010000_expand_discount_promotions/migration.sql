BEGIN;
-- Extend the allowed codes only. All existing orders, prices and legacy codes remain untouched.
ALTER TABLE orders DROP CONSTRAINT orders_discount_kind_ck;
ALTER TABLE orders ADD CONSTRAINT orders_discount_kind_ck CHECK (
  discount_kind IS NULL OR (payment_mode = 'MANUAL_TRANSFER' AND discount_kind IN (
    'NONE','EARLY_BIRD','GROUP','HANDONG','NAME_NA','PARTNER_CHURCH','STUDENT','HANDONG_ALUMNI','YOUTH','NAZIR_FAMILY',
    'NON_CAPITAL_REGION','DISABILITY','SENIOR'
  ))
);
COMMIT;
