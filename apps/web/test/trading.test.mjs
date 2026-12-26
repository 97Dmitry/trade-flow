import assert from 'node:assert/strict';
import test from 'node:test';
import { minor, decimal, money } from '../app/shared/lib/format.ts';
import { clock, mergeSnapshot, remaining } from '../app/auctions/[id]/model/snapshot.ts';

test('Сумма за всю партию: ввод и форматирование без потери копеек', () => {
  for (const value of ['0', '1', '100', '10101', '999999999999999']) {
    assert.equal(minor(decimal(value)), value);
  }
  assert.equal(money('-12345678900'), '-123 456 789,00 ₽');
  assert.equal(minor('0.1'), '10');
  for (const value of ['1e3', '-1', '1,000', '10.00₽', '00', '', '10000000000000']) {
    assert.equal(minor(value), null);
  }
});

const live = {
  card: {
    version: 2,
    phase: 'LIVE',
    serverTime: '2026-02-01T00:00:00.000Z',
    endsAt: '2026-02-01T00:02:00.000Z',
  },
  synchronizedAt: 50,
  wallet: { version: '9007199254740992' },
};

test('Версии кошелька и лота движутся независимо при запоздавшем HTTP-ответе', () => {
  const newer = {
    ...live,
    card: { ...live.card, version: 3 },
    wallet: { version: '9007199254740991' },
  };
  assert.deepEqual(mergeSnapshot(live, newer), { ...live, card: newer.card });
  const late = {
    ...live,
    card: { ...live.card, version: 1 },
    wallet: { version: '9007199254740993' },
    synchronizedAt: 80,
  };
  assert.deepEqual(mergeSnapshot(live, late), { ...live, wallet: late.wallet });
});

test('Фаза меняется без изменения версии, таймер опирается на serverTime', () => {
  const expired = {
    ...live,
    card: { ...live.card, phase: 'SETTLING', serverTime: live.card.endsAt },
  };
  assert.deepEqual(mergeSnapshot(live, expired), expired);
  assert.deepEqual(mergeSnapshot(expired, live), expired);
  assert.equal(remaining(expired, 120050), null);
  assert.equal(remaining(live, 120049), 1);
  assert.equal(remaining(live, 120051), 0);
  assert.equal(clock(remaining(live, 1050)), '00:01:59');
  assert.equal(clock(86400), '24:00:00');
});
