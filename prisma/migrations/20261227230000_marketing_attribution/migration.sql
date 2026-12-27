-- Additive only. Existing orders have no attribution row (unknown).
BEGIN;
SET LOCAL lock_timeout = '3s';
CREATE TABLE marketing_visitors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash char(64) NOT NULL UNIQUE,
  consent_version varchar(32) NOT NULL,
  consented_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at timestamptz(6) NOT NULL,
  CONSTRAINT marketing_visitors_expiry_ck CHECK (expires_at > consented_at)
);
CREATE INDEX marketing_visitors_expiry_idx ON marketing_visitors(expires_at);
CREATE TABLE marketing_visits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visitor_id uuid NOT NULL,
  touch jsonb NOT NULL,
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT marketing_visits_visitor_fk FOREIGN KEY (visitor_id) REFERENCES marketing_visitors(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT marketing_visits_time_ck CHECK (last_seen_at >= created_at)
);
CREATE INDEX marketing_visits_visitor_created_idx ON marketing_visits(visitor_id, created_at, id);
CREATE TABLE marketing_order_attributions (
  order_id uuid PRIMARY KEY,
  visitor_id uuid NOT NULL,
  first_touch jsonb NOT NULL,
  last_touch jsonb NOT NULL,
  captured_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT marketing_attributions_order_fk FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT marketing_attributions_visitor_fk FOREIGN KEY (visitor_id) REFERENCES marketing_visitors(id) ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE INDEX marketing_attributions_visitor_idx ON marketing_order_attributions(visitor_id);
COMMIT;
