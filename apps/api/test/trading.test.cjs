const { test } = require('node:test');
const assert = require('node:assert/strict');
const fc = require('fast-check');
const { decide, validPrice, minimum } = require('../dist/src/auction/domain/bidding');
const lot = {
  status: 'PUBLISHED',
  start_minor: '10000000',
  step_minor: '500000',
  starts_at: new Date(0),
  ends_at: new Date(120000),
  hard_ends_at: new Date(720000),
};
test('LOT-03: 31, 30, 8 секунд и жёсткая граница', () => {
  for (const [t, end, want] of [
    [89000, 120000, 120000],
    [90000, 120000, 120000],
    [112000, 120000, 142000],
    [707000, 710000, 720000],
  ]) {
    assert.deepEqual(
      decide({ ...lot, ends_at: new Date(end) }, new Date(t), '10000000', '10000000', false),
      { accepted: true, endsAt: new Date(want) },
    );
  }
});
test('BID-01 BID-02: цена и максимальная ставка', () => {
  for (const v of ['0', '00', '-1', '1.5', 1500, '1e9', '100000000000001']) assert(!validPrice(v));
  assert.equal(minimum('1', '1', '100000000000000'), null);
  const check = (amount, leading, price) =>
    decide(lot, new Date(1), amount, amount, leading, price);
  for (const [amount, leading, price, code] of [
    ['9999999', false, null, 'BID_TOO_LOW'],
    ['10500000', true, '10000000', 'ALREADY_LEADING'],
    ['10499999', false, '10000000', 'BID_TOO_LOW'],
  ]) {
    assert.equal(check(amount, leading, price).code, code);
  }
  assert(check('10625001', false, '10000000').accepted);
});

test('Принятая ставка сохраняет не менее 30 с до конца, пока позволяет жёсткий срок', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 120000, max: 720000 }),
      fc.integer({ min: 0, max: 120000 }),
      (end, remaining) => {
        const t = end - remaining;
        const result = decide(
          { ...lot, ends_at: new Date(end) },
          new Date(t),
          lot.start_minor,
          lot.start_minor,
          false,
        );
        if (remaining === 0) return assert.equal(result.code, 'BIDDING_CLOSED');
        assert(result.accepted);
        const extra = +result.endsAt - end;
        assert(extra >= 0 && +result.endsAt <= 720000);
        if (remaining >= 30000) assert.equal(extra, 0);
        else assert(+result.endsAt === 720000 || +result.endsAt - t === 30000);
      },
    ),
    { seed: 427, numRuns: 1000 },
  );
});

test('Денежный минимум точен до копейки, в том числе у предельной суммы', () => {
  const max = 100000000000000n;
  const amount = fc.bigInt({ min: 1n, max });
  fc.assert(
    fc.property(amount, amount, (price, step) => {
      const next = minimum('1', String(step), String(price));
      if (price + step > max) return assert.equal(next, null);
      assert(validPrice(next));
      assert.equal(BigInt(next) - price, step);
      const terms = { ...lot, start_minor: '1', step_minor: String(step) };
      const check = (v, available) =>
        decide(terms, new Date(1), v, available, false, String(price));
      assert.equal(check(next, String(price + step - 1n)).code, 'INSUFFICIENT_FUNDS');
      assert.equal(check(String(price + step - 1n), next).code, 'BID_TOO_LOW');
      assert(check(next, next).accepted);
    }),
    { seed: 428, numRuns: 1000 },
  );
});
