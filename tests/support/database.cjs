// Не принимаем произвольные URI, включая query-параметры с подменой хоста.
const { NODE_ENV, TF_RUN, TF_SECRET, TF_PG_PORT, TF_REDIS_PORT, DATABASE_URL, REDIS_URL } =
  process.env;
const connectionString = `postgresql://runner:${TF_SECRET}@127.0.0.1:${TF_PG_PORT}/tf_test_${TF_RUN}`;

if (
  NODE_ENV !== "test" ||
  process.env.TRADEFLOW_MODE !== "demo" ||
  !/^[a-f0-9]{16}$/.test(TF_RUN) ||
  !/^[a-f0-9]{48}$/.test(TF_SECRET) ||
  ![TF_PG_PORT, TF_REDIS_PORT].every(
    (p) => /^\d{4,5}$/.test(p) && Number(p) > 1024 && Number(p) <= 65535,
  ) ||
  DATABASE_URL !== connectionString ||
  REDIS_URL !== `redis://:${TF_SECRET}@127.0.0.1:${TF_REDIS_PORT}`
) {
  throw new Error("Isolated test runner required: pnpm test:integration");
}

module.exports = { connectionString };
