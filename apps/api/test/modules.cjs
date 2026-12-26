const { Test } = require('@nestjs/testing');
const { AppModule } = require('../dist/src/app.module');
const { WorkerModule } = require('../dist/src/worker.module');
const { AuctionClosingWorker } = require('../dist/src/auction/settlement.module');
const { OutboxPublisher } = require('../dist/src/outbox');
const { DiscoveryModule, DiscoveryService } = require('@nestjs/core');
const assert = require('node:assert/strict');

(async () => {
  const modules = [WorkerModule, AppModule, ...Reflect.getMetadata('imports', AppModule)];
  for (const target of modules) {
    const ref = await Test.createTestingModule({ imports: [target, DiscoveryModule] }).compile();
    const discovery = ref.get(DiscoveryService);
    if (target === WorkerModule) {
      assert.deepEqual(
        discovery.getControllers().map((c) => c.name),
        [],
      );
      assert(ref.get(AuctionClosingWorker));
      assert(ref.get(OutboxPublisher));
    } else {
      assert(
        !discovery
          .getProviders()
          .some((p) => [AuctionClosingWorker, OutboxPublisher].includes(p.metatype)),
      );
    }
    console.log('DI:', target.name);
    await ref.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
