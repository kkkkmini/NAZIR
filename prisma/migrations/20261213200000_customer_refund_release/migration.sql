BEGIN;

ALTER TABLE refunds
  ADD COLUMN customer_seats_released_at timestamptz,
  ADD COLUMN refund_destination_encrypted text;

COMMIT;
