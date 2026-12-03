BEGIN;

ALTER TABLE session_seats
  ADD COLUMN reserve_release_eligible boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT session_seats_reserve_release_requires_blocked
    CHECK (NOT reserve_release_eligible OR status = 'BLOCKED');

COMMIT;
