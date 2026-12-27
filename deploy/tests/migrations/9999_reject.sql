-- Только тестовый образ CLI: проверяется откат всей транзакции при сбое DDL.
CREATE TABLE tf_test_forbidden (id integer PRIMARY KEY);

DO $$
BEGIN
  RAISE EXCEPTION 'TF_EXPECTED_MIGRATION_FAILURE';
END
$$;
