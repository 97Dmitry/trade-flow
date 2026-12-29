const assert = require("node:assert/strict");
const { createRequire } = require("node:module");
const { cli } = require("./apps.cjs");

// Изолированный тестовый процесс. Запускаем настоящий relay только когда
// оператор уже прочитал неопубликованный ID из своего конечного набора.
exports.whenPending = async function whenPending(id, publish, run) {
  const { Client } = createRequire(cli.resolve("@tradeflow/platform/cli"))("pg");
  const query = Client.prototype.query;
  let observed = false;

  Client.prototype.query = function (sql, ...args) {
    const result = query.call(this, sql, ...args);
    if (
      observed ||
      typeof sql !== "string" ||
      !/FROM\s+event_deliveries\b/.test(sql) ||
      !args[0]?.[0]?.includes?.(id)
    )
      return result;

    return result.then(async (data) => {
      assert.equal(data.rows.find((row) => row.event_id === id)?.status, "pending");
      observed = true;
      await publish();

      return data;
    });
  };

  try {
    const result = await run();

    assert(observed, "Оператор не дождался обязательной публикации");

    return result;
  } finally {
    Client.prototype.query = query;
  }
};

// Между последним чтением Kafka и транзакцией фиксации смены поколения.
// Второй клиент публикует инцидент, пока оператор ещё не взял блокировку.
exports.beforeActivation = async function beforeActivation(publish, run) {
  const { Client } = createRequire(cli.resolve("@tradeflow/platform/cli"))("pg");
  const query = Client.prototype.query;
  let observed = false;

  Client.prototype.query = function (sql, ...args) {
    if (observed || this.user !== "tf_operator" || sql !== "BEGIN")
      return query.call(this, sql, ...args);

    observed = true;

    return publish().then(() => query.call(this, sql, ...args));
  };

  try {
    await run();
    assert(observed, "Оператор не дошёл до фиксации смены поколения");
  } finally {
    Client.prototype.query = query;
  }
};
