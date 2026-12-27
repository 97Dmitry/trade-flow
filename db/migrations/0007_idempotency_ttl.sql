-- TTL для ключей идемпотентности (раздел 6.1)
-- Ключи старше 24 часов считаются истёкшими и не блокируют повторные запросы
ALTER TABLE idempotency_keys
  ADD COLUMN expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '24 hours');

CREATE INDEX idx_idempotency_keys_expires_at ON idempotency_keys (expires_at);
