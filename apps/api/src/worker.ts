import { WorkerModule, AuctionClosingWorker } from './worker.module';
import { randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { setTimeout as pause } from 'node:timers/promises';
import { OutboxPublisher } from './outbox';
import { current, log, metrics, startTracing, stopTracing, finish } from './core/telemetry';
import { workerMetrics } from './metrics/worker';
import { validateRuntime } from './core/config';

async function run() {
  validateRuntime('worker');
  startTracing('worker');
  const app = await NestFactory.createApplicationContext(WorkerModule, {
    logger: false,
    abortOnError: false,
  });
  const stopMetrics = await workerMetrics();
  let stopping = false;
  for (const signal of ['SIGTERM', 'SIGINT'])
    process.once(signal, () => {
      stopping = true;
    });
  async function poll(name: string, next: () => Promise<boolean>) {
    while (!stopping) {
      const start = performance.now();
      const scope = { requestId: randomUUID() };
      try {
        if (await current.run(scope, next)) {
          if (name === 'settlement') finish(scope, name, performance.now() - start);
          continue;
        }
      } catch {
        metrics.workerFailures.inc({ operation: name });
        finish({ ...scope, code: 'WORKER_RETRY' }, name, performance.now() - start);
      }
      await pause(500);
    }
  }
  const auctions = app.get(AuctionClosingWorker),
    publisher = app.get(OutboxPublisher);
  await Promise.all([
    poll('settlement', () => auctions.closeNext()),
    poll('outbox', () => publisher.publishBatch()),
  ]);
  await stopMetrics();
  await app.close();
  await stopTracing();
}
void run().catch(() => {
  log.error({ operation: 'worker.start', code: 'BOOTSTRAP_FAILED' });
  process.exit(1);
});
