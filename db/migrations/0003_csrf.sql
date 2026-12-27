-- language=SQL
-- Stage 1: CSRF token column in sessions
ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS csrf_token TEXT NULL;
