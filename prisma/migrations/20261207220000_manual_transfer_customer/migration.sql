BEGIN;
ALTER TABLE orders ADD COLUMN deposit_sender_name TEXT,
 ADD CONSTRAINT orders_deposit_sender_mode_ck CHECK(payment_mode='MANUAL_TRANSFER' OR deposit_sender_name IS NULL);
ALTER TABLE pii_erasure_logs DROP CONSTRAINT pii_erasure_logs_fields_ck;
ALTER TABLE pii_erasure_logs ADD CONSTRAINT pii_erasure_logs_fields_ck CHECK(
 fields IS NOT NULL AND cardinality(fields)>=1 AND fields <@ ARRAY['verified_name','verified_phone','provider_context_encrypted','subject_key_hash','customer_name','customer_phone','customer_email','deposit_sender_name']::VARCHAR(40)[]);
COMMIT;
