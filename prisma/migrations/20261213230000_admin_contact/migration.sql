BEGIN;
ALTER TABLE admins ADD COLUMN phone_encrypted text;
COMMIT;
