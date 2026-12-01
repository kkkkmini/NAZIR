BEGIN;
ALTER TABLE admins ADD COLUMN mfa_last_counter bigint;
ALTER TABLE admins ADD CONSTRAINT admins_mfa_counter_check CHECK (mfa_last_counter IS NULL OR (mfa_last_counter >= 0 AND mfa_secret_encrypted IS NOT NULL));
COMMIT;
