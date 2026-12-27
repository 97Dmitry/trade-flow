const assert = require("node:assert/strict");
const { createRequire } = require("node:module");
const { Socket } = require("node:net");
const { test } = require("node:test");

const api = createRequire(require.resolve("../../apps/api/package.json"));

api("reflect-metadata");
const { Test } = api("@nestjs/testing");
const { DiscoveryModule, DiscoveryService } = api("@nestjs/core");

function assertAcyclic(nodes, dependencies) {
  const done = new Set();
  const path = new Set();

  function visit(node) {
    if (done.has(node)) return;

    if (path.has(node)) {
      assert.fail(`Цикл Nest: ${[...path, node].map((item) => String(item.name)).join(" → ")}`);
    }

    path.add(node);

    for (const dependency of dependencies(node)) {
      if (dependency) visit(dependency);
    }

    path.delete(node);
    done.add(node);
  }

  for (const node of nodes) visit(node);
}

function checkGraph(ref, root, worker) {
  const discovery = ref.get(DiscoveryService);
  const controllers = discovery.getControllers();
  const providers = discovery.getProviders();
  if (worker)
    assert.deepEqual(
      controllers.map((c) => c.name),
      [],
      "HTTP в worker",
    );
  else assert.ok(controllers.length > 0, "В API нет HTTP-контроллеров");

  const modules = new Set(providers.map((p) => p.host));

  // Nest автоматически добавляет глобальные модули в imports каждого модуля.
  assertAcyclic(modules, (m) => [...m.imports].filter((dep) => !dep.isGlobal));
  assertAcyclic([...providers, ...controllers], (p) => [
    ...(p.getCtorMetadata() ?? []),
    ...(p.getPropertiesMetadata() ?? []).map((property) => property.wrapper),
  ]);

  const { PlaceBidHandler, CloseAuctionHandler } = api("@tradeflow/auction");
  const { OutboxPublisher, OutboxSubscriber, DatabaseService, UnitOfWork, OutboxService } =
    api("@tradeflow/platform");
  const bid = [PlaceBidHandler, OutboxSubscriber];
  const settlement = [CloseAuctionHandler, OutboxPublisher];
  const required = [DatabaseService, UnitOfWork, OutboxService, ...(worker ? settlement : bid)];
  const forbidden = worker ? bid : settlement;

  for (const type of [...required, ...forbidden]) {
    assert.equal(typeof type, "function", `${root.name}: отсутствует публичный экспорт провайдера`);
    const registrations = providers.filter(
      (p) => p.token === type || p.metatype === type || p.instance instanceof type,
    );
    const message = `${root.name}: ${type.name} в [${registrations.map((p) => p.host.name).join(", ")}]`;

    if (forbidden.includes(type)) {
      assert.equal(registrations.length, 0, message);
    } else {
      const concrete = registrations.filter((p) => !p.isAlias);

      assert.equal(concrete.length, 1, message);
      assert.ok(concrete[0].instance instanceof type, message);
      assert.equal(ref.get(type), concrete[0].instance, message);
    }
  }
}

for (const [name, file] of [
  ["AppModule", "../../apps/api/dist/app.module.js"],
  ["WorkerModule", "../../apps/worker/dist/worker.module.js"],
]) {
  test(`${name}: изолированный граф Nest без циклов и чужих провайдеров`, async (t) => {
    const connect = t.mock.method(Socket.prototype, "connect", () => {
      assert.fail(`${name}: попытка подключения при сборке DI`);
    });
    const root = require(file)[name];
    // Не вызываем init(): lifecycle hooks открывают соединения с PostgreSQL и Redis.
    const ref = await Test.createTestingModule({ imports: [root, DiscoveryModule] }).compile();

    try {
      checkGraph(ref, root, name === "WorkerModule");
    } finally {
      await ref.close();
    }

    assert.equal(connect.mock.callCount(), 0);
  });
}
