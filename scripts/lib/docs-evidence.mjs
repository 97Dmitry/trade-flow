import assert from 'node:assert/strict';
import { stripVTControlCharacters } from 'node:util';
import { registry } from './docs-registry.mjs';

export function checkKey(path, name) {
  return `${path}#${name}`;
}

// Только итоговые строки конкретного сценария. Для составных сценариев нужны все части.
function markers(key) {
  const line = `TF-CHECK ${key}`;
  switch (key) {
    case 'tests/integration/auctions/golden.test.cjs#main':
      return [
        'BID-03 FIN-02 FIN-03 FIN-04 FIN-05 FAIL-01 IDEM-01: 6 шагов, 8 операций, 16 строк, 1 сделка',
        'LOT-01 LOT-02: версии, расписание, четыре границы времени и SETTLING',
        `${line}:replay`,
      ];
    case 'tests/integration/failures/transaction-rollback.test.cjs#rollback':
      return [`${line}:RELEASE`, `${line}:outbox`];
    case 'tests/integration/contracts/http.test.cjs#run':
      return [`AUTH-01: ${line}`];
    case 'tests/integration/identity/invitations.test.cjs#checkInvitations':
    case 'tests/integration/identity/access.test.cjs#checkAccess':
      return [`AUTH-02: ${line}`];
    case 'tests/e2e/auction-round.mjs#exercise':
      return [
        'UI-01 BASE-04: 390, 768, 1440 px, учебные средства, клавиатура, ошибки и фокус',
        /^LIVE-01 IDEM-01: offline, восстановление \d+ мс, потерянный ответ повторён с прежним ключом$/,
        /^LIVE-02: пропуск версии, повтор, рестарт gateway, восстановление без последнего сигнала за \d+ мс$/,
        'LIVE-03: сумма в диалоге сохранена, автоматического повышения нет',
        'LIVE-03: закрытие офлайн, итог после возврата сети, приватность сигналов',
      ];
    default:
      return [line];
  }
}

export function bindings(command) {
  return registry.flatMap(([id, , , ...tests]) =>
    tests
      .filter((test) => test[2] === command)
      .map(([path, name]) => ({
        id,
        name,
        key: checkKey(path, name),
      })),
  );
}

export function observer(command) {
  const pending = new Map(
    bindings(command).map(({ key, name }) => [
      key,
      command === 'pnpm test' ? [name] : markers(key),
    ]),
  );
  const observed = new Set();
  return {
    observed,
    accept(line) {
      const value =
        command === 'pnpm test'
          ? stripVTControlCharacters(line)
              .trim()
              .match(/^(?:✔ |ok \d+ - )(.+?)(?: \([\d.]+ms\))?$/)?.[1]
          : line;
      for (const [key, parts] of pending) {
        const index = parts.findIndex((part) =>
          typeof part === 'string' ? part === value : part.test(value),
        );
        if (index < 0) continue;
        parts.splice(index, 1);
        if (!parts.length) observed.add(key);
      }
    },
  };
}

export function passRecord(fact, revision, command, ids) {
  assert(fact?.code === 0 && !fact.error && !fact.signal, `Нет успеха: ${command}`);
  assert.equal(fact.revision, revision, 'Другая версия исходников');
  assert.equal(fact.command, command);
  assert(Array.isArray(fact.observed) && ids.length);
  const checks = bindings(command);
  const keys = new Set();
  for (const id of ids) {
    const required = checks.filter((check) => check.id === id);
    assert(required.length, `Unknown check: ${id} ${command}`);
    for (const { key } of required) {
      assert(fact.observed.includes(key), `Нет отметки: ${command} ${id} ${key}`);
      keys.add(key);
    }
  }
  return [
    'TF-RUN',
    revision,
    command,
    fact.environment,
    'pass',
    ids.join(' '),
    JSON.stringify([...keys]),
  ].join(' | ');
}
