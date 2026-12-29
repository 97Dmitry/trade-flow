require("../../support/database.cjs");
const { fork } = require("node:child_process");
const { mkdtemp, rm } = require("node:fs/promises");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { randomUUID, randomInt } = require("node:crypto");
const { once } = require("node:events");
const assert = require("node:assert/strict");
const { api, cli, search } = require("../../support/apps.cjs");
const { url, flush, round, until } = require("../../support/platform-round.cjs");
const { broker } = require("../../support/broker.cjs");
const { opensearch } = require("../../support/opensearch.cjs");

const { bootstrapTopics, capture, bootstrapData, waitForFence, verifySearch, projectionTopics } =
  cli("@tradeflow/platform/cli");
const { projectionControl, ProjectionClient, kafkaAdmin, partitionVector, groupLag } =
  api("@tradeflow/platform");
const { SearchNode, BulkWriter } = search("./dist/infrastructure/opensearch/writer");
const { bootstrap, currentAlias, switchAlias, reconcile, confirmDocuments } = search(
  "./dist/infrastructure/opensearch/cli",
);
const { physical } = search("./dist/domain");
const { documentOf } = search("./dist/application");
const { seed } = require("./corpus.cjs");

const password = () => randomUUID() + randomUUID();

// RequestGuard captures the allowed origins when the first API is imported.
process.env.ALLOWED_ORIGINS = `http://127.0.0.1:${randomInt(34000, 37000)}`;

async function rig(action, existing, documents, upgrade) {
  const resources = [];
  const clean = (fn) => resources.push(fn);

  try {
    const os = existing ?? (await opensearch(process.env.TF_RUN));
    if (!existing) clean(() => os.close());

    const admin = new SearchNode(os.env("admin"));

    clean(() => admin.close());
    const dir = await mkdtemp(join(tmpdir(), "tf-generation-"));

    clean(() => rm(dir, { recursive: true, force: true }));
    const k = await broker(process.env.TF_RUN);

    clean(() => k.close());
    await bootstrapTopics(k.auth("ddl"));
    const auth = k.auth("search"),
      db = url("operator"),
      secret = password(),
      statusSecret = password();
    const control = await projectionControl(
      url("relay"),
      [{ url: url("search"), auth, secret, statusSecret }],
      "127.0.0.1",
      0,
    );

    clean(() => control.close());
    const status = new ProjectionClient(
      control.address,
      statusSecret,
      "search",
      "tf.local.search.active",
    );

    await assert.rejects(status.post("applied", {}));
    await assert.rejects(
      new ProjectionClient(control.address, secret, "search", "tf.local.search.active").post(
        "status",
        {},
      ),
    );
    const kafka = kafkaAdmin(auth);

    clean(() => kafka.close());
    const children = new Set();
    const logs = [];

    function child(entry, env, crash = false) {
      const proc = fork(search.resolve(`./dist/${entry}.js`), [], {
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          NODE_ENV: "test",
          PROJECTION_URL: control.address,
          ...env,
        },
        execArgv: crash
          ? ["--require", require.resolve("./crash.cjs")]
          : entry === "main"
            ? ["--require", require.resolve("./count-pits.cjs")]
            : [],
        silent: true,
      });

      children.add(proc);
      let started = false;

      proc.stdout.on("data", (v) => {
        logs.push(v.toString());
        if (v.toString().includes("INDEXER_STARTED")) started = true;
      });
      proc.waitStarted = () =>
        until(
          () => {
            if (!children.has(proc)) throw Error("Indexer stopped during startup");

            return started;
          },
          "indexer startup",
          15000,
        );
      proc.stderr.on("data", (v) => logs.push(v.toString()));
      proc.done = once(proc, "exit").then((exit) => {
        children.delete(proc);

        return exit;
      });

      proc.stop = async () => {
        if (!children.has(proc)) return;
        proc.kill("SIGTERM");
        const timeout = setTimeout(() => proc.kill("SIGKILL"), 15000);

        try {
          return await proc.done;
        } finally {
          clearTimeout(timeout);
        }
      };

      return proc;
    }

    clean(() => Promise.all([...children].map((p) => p.stop())));
    const generations = new Map();

    async function build(gen, overlap) {
      const index = await bootstrap(admin, os.env("admin", gen));
      const writer = new SearchNode(os.env("writer", gen));

      clean(() => writer.close());
      const bulk = new BulkWriter(writer, gen);
      const path = join(dir, gen);
      const { hash } = await capture(db, auth, "search", path);
      const group = await bootstrapData(db, auth, "search", gen, path, hash, async (part) => {
        if (overlap) {
          await overlap();
          overlap = null;
        }

        const data = part.events
          .filter((e) => e.eventType === "AuctionSearchDocumentChanged")
          .map(documentOf);

        assert.equal(data.length, part.lots.length);
        await bulk.write(data);
      });
      const start = (crash = false) =>
        child(
          "indexer",
          {
            ...os.env("writer", gen),
            KAFKA_BROKERS: auth.bootstrapBrokers.join(","),
            KAFKA_USERNAME: "search",
            KAFKA_PASSWORD: auth.password,
            PROJECTION_KEY: secret,
          },
          crash,
        );
      const verify = (
        activate = false,
        transform = (v) => v,
        live = false,
        replacement,
        loseReply = false,
        intent,
      ) =>
        verifySearch(
          db,
          auth,
          gen,
          async (events) => reconcile(admin, gen, await transform(events), live),
          activate
            ? {
                ...intent,
                read: () => currentAlias(admin),
                move: async (previous) => {
                  await switchAlias(admin, gen, previous ? physical(previous) : null);
                  if (loseReply) throw Error("REPLY_LOST");
                },
              }
            : undefined,
          live ? async (pairs) => confirmDocuments(pairs) : undefined,
          replacement,
        );
      const result = {
        index,
        gen,
        control: new ProjectionClient(control.address, secret, "search", group),
        group,
        start,
        verify,
        lag: async () =>
          groupLag(kafka, group, await partitionVector(kafka, projectionTopics("search"))),
        fence: () => waitForFence(db, auth, "search", group, path, hash, 45000),
        repeat: () =>
          bootstrapData(db, auth, "search", gen, path, hash, async () =>
            assert.fail("replayed an imported archive"),
          ),
        read: async (id) => (await admin.request("GET", `/${index}/_doc/${id}`))._source,
      };

      generations.set(gen, result);

      return result;
    }

    const f = await round({ start: Date.now() });

    clean(() => f.close());
    const activate = await upgrade?.({ f, k, admin, os, clean });
    const draft = await f.request(
      0,
      "/auctions",
      "POST",
      {
        title: "Секретный черновик ZX909",
        description: "Черновик продавца без публикации",
        categoryId: (await f.request(0, "/categories")).items[0].id,
        city: "Москва",
        unit: "шт",
        quantity: 1,
        durationSeconds: 120,
        startMinor: "10000",
        stepMinor: "500",
        startsAt: "now",
      },
      201,
    );

    await seed(f, documents);
    const publish = () => flush(k);

    await publish();
    const first = await build("g0002");
    if (activate)
      await activate({
        first,
        status,
        dir,
        operator: { db, auth },
        control: (group) => new ProjectionClient(control.address, secret, "search", group),
      });

    const initial = await first.verify(true);

    assert.equal(initial.visible, 1001);
    await assert.rejects(first.read(draft.id), /404/);
    const port = randomInt(37000, 40500);
    const SEARCH_API_KEY = password();
    const address = "http://127.0.0.1:" + port;
    const startReader = () =>
      child("main", {
        ...os.env("reader"),
        SEARCH_API_KEY,
        SEARCH_STATUS_KEY: statusSecret,
        SEARCH_HOST: "127.0.0.1",
        SEARCH_PORT: String(port),
      });

    Object.assign(process.env, {
      SEARCH_API_KEY,
      SEARCH_CURSOR_KEY: password(),
      SEARCH_URL: address,
      CATALOG_ENGINE: "shadow",
    });
    let reader = startReader();
    const ready = () =>
      until(async () => {
        if (reader.exitCode !== null) throw Error("Search did not start");

        const res = await fetch(address + "/internal/v1/auctions/search", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        }).catch(() => null);

        return res?.status === 401;
      }, "reader auth");

    await ready();
    const { candidates } = api("./dist/http/search/search-client.js");
    const lookup = (query, time = f.start) =>
      candidates(
        {
          cutAt: new Date(time).toISOString(),
          limit: 25,
          sort: "ending_soon",
          preview: true,
          ...query,
        },
        AbortSignal.timeout(2500),
        f.accounts[1].orgId,
      );

    await action({
      f,
      dir,
      first,
      lookup,
      status,
      operator: { db, auth },
      async expireRange({ topic, partition, offset, committed }) {
        assert(!existing && projectionTopics("search").includes(topic));
        assert(committed !== null && BigInt(committed) < BigInt(offset));
        const ddl = kafkaAdmin(k.auth("ddl"));

        try {
          await ddl.deleteRecords({
            topics: [{ name: topic, partitions: [{ partition, offset: BigInt(offset) }] }],
          });
          const positions = await partitionVector(ddl, [topic]);

          assert.equal(positions.find((p) => p.partition === partition).first, offset);
        } finally {
          await ddl.close();
        }
      },
      os,
      build,
      admin,
      publish,
      logs,
      get reader() {
        return reader;
      },
      async rotate() {
        assert.deepEqual(await reader.stop(), [0, null]);
        reader = startReader();
        await ready();
      },
      generations,
      draft,
    }).catch((e) => {
      console.error(
        "Search worker codes:",
        logs.flatMap((s) => s.match(/"code":"[A-Z0-9_a-z]+"/g) ?? []).slice(-8),
      );
      throw e;
    });
    assert(
      ![
        secret,
        statusSecret,
        SEARCH_API_KEY,
        auth.password,
        "R-740",
        "ZX909",
        f.accounts[1].email,
      ].some((v) => logs.join("").includes(v)),
    );
  } finally {
    for (const close of resources.reverse()) await close();
  }
}

module.exports = { rig };
