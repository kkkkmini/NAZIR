BEGIN;
ALTER TABLE orders ADD COLUMN discount_family_member_name text;
ALTER TABLE orders DROP CONSTRAINT orders_discount_kind_ck;
ALTER TABLE orders ADD CONSTRAINT orders_discount_kind_ck CHECK (discount_kind IS NULL OR (payment_mode = 'MANUAL_TRANSFER' AND discount_kind IN ('NONE','EARLY_BIRD','GROUP','HANDONG','NAME_NA','PARTNER_CHURCH','STUDENT','HANDONG_ALUMNI','YOUTH','NAZIR_FAMILY')));
ALTER TABLE orders ADD CONSTRAINT orders_discount_family_name_ck CHECK (
 (discount_kind IS DISTINCT FROM 'NAZIR_FAMILY' AND discount_family_member_name IS NULL) OR
 (discount_kind IS NOT DISTINCT FROM 'NAZIR_FAMILY' AND (discount_family_member_name IS NOT NULL OR customer_pii_erased_at IS NOT NULL))
);
ALTER TABLE pii_erasure_logs DROP CONSTRAINT pii_erasure_logs_fields_ck;
ALTER TABLE pii_erasure_logs ADD CONSTRAINT pii_erasure_logs_fields_ck CHECK (
 fields IS NOT NULL AND cardinality(fields)>=1 AND fields <@ ARRAY['verified_name','verified_phone','provider_context_encrypted','subject_key_hash','customer_name','customer_phone','customer_email','deposit_sender_name','discount_family_member_name']::varchar(40)[]);
-- The operational backup role uses column-level SELECT grants in production.
DO $$
BEGIN
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='nazir_backup_reader') THEN
  GRANT SELECT (discount_kind, discount_family_member_name) ON orders TO nazir_backup_reader;
 END IF;
END $$;
COMMIT;
