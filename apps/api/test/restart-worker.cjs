const { spawn } = require('node:child_process');
const { once } = require('node:events');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { setTimeout: pause } = require('node:timers/promises');
const { OutboxService } = require('../dist/src/outbox/services/outbox.service');

exports.restartWorker = async (db, app, id) => {
  const service = app.get(OutboxService);
  const all = (await Promise.all([service.claim(), service.claim()])).flat();
  assert(all.length > 0);
  assert.equal(new Set(all.map((e) => e.event_id)).size, all.length);
  for (const e of all) {
    assert.equal(await service.complete(e.event_id, randomUUID(), true), false);
    assert.equal(await service.complete(e.event_id, randomUUID(), false), false);
    assert.equal(await service.complete(e.event_id, e.lease_token, false), true);
  }
  const worker = spawn(process.execPath, ['dist/src/worker.js'], {
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const exited = once(worker, 'exit', { signal: AbortSignal.timeout(16000) });
  try {
    const deadline = Date.now() + 12000;
    while ((await db.query('SELECT 1 FROM outbox WHERE published_at IS NULL LIMIT 1')).length) {
      assert.equal(worker.exitCode, null);
      assert(Date.now() < deadline, 'Worker failed to drain queue');
      await pause(150);
    }
    assert.equal((await db.query(`SELECT * FROM deals WHERE auction_id=$1`, [id])).length, 1);
    assert.equal(
      (
        await db.query(`SELECT * FROM journal_transactions WHERE auction_id=$1 AND kind='SETTLE'`, [
          id,
        ])
      ).length,
      1,
    );
  } finally {
    worker.kill('SIGTERM');
    assert.deepEqual(await exited, [0, null]);
  }
  console.log('FAIL-02: SETTLING, отдельный worker, один SETTLE, очередь восстановлена');
};
