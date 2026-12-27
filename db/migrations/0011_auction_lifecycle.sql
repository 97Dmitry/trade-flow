UPDATE auctions
SET status = 'PUBLISHED'
WHERE status = 'SETTLING';

ALTER TABLE auctions
  DROP CONSTRAINT auctions_status_check,
  ADD CHECK (status IN ('DRAFT', 'PUBLISHED', 'CANCELLED', 'SOLD', 'UNSOLD')),
  ALTER description DROP NOT NULL,
  ALTER category_id DROP NOT NULL,
  ALTER city DROP NOT NULL,
  ALTER quantity DROP NOT NULL,
  ALTER unit DROP NOT NULL,
  ALTER start_minor DROP NOT NULL,
  ALTER step_minor DROP NOT NULL,
  ALTER duration_seconds DROP NOT NULL,
  ADD COLUMN last_close_error text,
  ADD CHECK (
    status IN ('DRAFT', 'CANCELLED')
    OR num_nulls(
      description,
      category_id,
      city,
      quantity,
      unit,
      start_minor,
      step_minor,
      duration_seconds
    ) = 0
  );

CREATE INDEX auctions_due ON auctions (ends_at, id)
WHERE status = 'PUBLISHED';

DROP INDEX idx_auctions_status_ends_at;

ALTER TABLE outbox
  ALTER version TYPE bigint;
