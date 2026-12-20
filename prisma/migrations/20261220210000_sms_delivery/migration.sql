-- Independent transactional-message ledger; never stores recipient or message body.
BEGIN;
CREATE TABLE sms_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_key varchar(100) NOT NULL,
  order_id uuid NOT NULL,
  kind varchar(24) NOT NULL,
  status varchar(20) NOT NULL,
  provider_message_id varchar(80),
  provider_group_id varchar(80),
  failure_code varchar(40),
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT sms_deliveries_event_key_uq UNIQUE(event_key),
  CONSTRAINT sms_deliveries_order_fk FOREIGN KEY(order_id) REFERENCES orders(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT sms_deliveries_kind_ck CHECK(kind IN ('CONFIRMED','REFUNDED','REMINDER')),
  CONSTRAINT sms_deliveries_status_ck CHECK(status IN ('SENDING','ACCEPTED','FAILED','UNKNOWN','MOCKED','SKIPPED'))
);
CREATE INDEX sms_deliveries_created_at_idx ON sms_deliveries(created_at);
CREATE INDEX sms_deliveries_order_id_idx ON sms_deliveries(order_id);
COMMIT;
