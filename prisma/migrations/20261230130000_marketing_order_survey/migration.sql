-- Optional order survey; no existing order rows are modified.
BEGIN;
SET LOCAL lock_timeout = '3s';
CREATE TABLE marketing_order_surveys (
  order_id uuid PRIMARY KEY,
  source_code varchar(20) NOT NULL,
  detail varchar(60),
  consent_version varchar(32) NOT NULL,
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at timestamptz(6) NOT NULL,
  CONSTRAINT marketing_order_surveys_order_fk FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT marketing_order_surveys_source_ck CHECK (source_code IN ('REFERRAL','ORGANIZATION','SOCIAL','SEARCH','OTHER','UNKNOWN')),
  CONSTRAINT marketing_order_surveys_detail_ck CHECK ((source_code='OTHER' AND detail IS NOT NULL AND length(btrim(detail))>0) OR (source_code<>'OTHER' AND detail IS NULL)),
  CONSTRAINT marketing_order_surveys_expiry_ck CHECK (expires_at>created_at)
);
CREATE INDEX marketing_order_surveys_expiry_idx ON marketing_order_surveys(expires_at);
COMMIT;
