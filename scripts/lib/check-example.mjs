import assert from "node:assert/strict";

// Автономные процессы читают эти флаги без Compose. Профили TF_STACK
// получают собственную конфигурацию после проверки зависимостей.
const compatible = {
  KAFKA_RELAY_ENABLED: "false",
  NOTIFICATION_TRANSPORT: "redis",
  ANALYTICS_ENABLED: "false",
  CATALOG_ENGINE: "postgres",
};

export function checkExample(example, source) {
  const settings = new Map();

  for (const line of example.split(/\r?\n/)) {
    if (/^\s*(#|$)/.test(line)) continue;

    const assignment = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);

    assert(assignment, "Неверная строка .env.example");
    const [, key, value] = assignment;

    assert(!settings.has(key), `Повтор параметра ${key}`);
    settings.set(key, value);
  }

  const referenced = new Set(Array.from(source.matchAll(/\$\{([A-Z0-9_]+):-/g), ([, key]) => key));

  for (const [key, value] of Object.entries(compatible)) {
    assert.equal(settings.get(key), value, `Нарушен совместимый режим ${key}`);
    referenced.add(key);
  }

  assert.deepEqual(
    [...settings.keys()].sort(),
    [...referenced].sort(),
    "Переменные .env.example, Compose и автономных процессов разошлись",
  );

  return settings.size;
}
