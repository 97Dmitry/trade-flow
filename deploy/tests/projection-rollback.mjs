import assert from "node:assert/strict";
import { basename } from "node:path";
import { readFileSync } from "node:fs";
import { open } from "../scripts/cluster.mjs";
import { run } from "../scripts/local.mjs";
import { demo, job, ledger } from "../scripts/jobs.mjs";
import { base, checkImages, revision, rollback } from "../scripts/release.mjs";
import { verifyProjection } from "../scripts/projections.mjs";
import { round } from "../../scripts/lib/round.mjs";
import { history, inspectDb, until } from "./support.mjs";

// Только для скрытого маркера уже проданного лота одноразового стенда.
// Возвращаем исходный хеш, не меняя номер версии и позиции потребителя.
async function replaceHash() {
  const { SearchNode } = require("/app/apps/search/dist/infrastructure/opensearch/client");
  const { physical } = require("/app/apps/search/dist/domain");
  const { bulkBody } = require("/app/apps/search/dist/application");
  const node = new SearchNode();
  const path = "/" + physical("g0001");

  try {
    const { _source: doc } = await node.request("GET", path + "/_doc/" + process.env.LOT);
    const broken = "0".repeat(64);
    if (
      doc.visible !== false ||
      doc.auctionId !== process.env.LOT ||
      (doc.contentHash === broken) !== !!process.env.ORIGINAL
    )
      throw Error();

    const hash = doc.contentHash;

    doc.contentHash = process.env.ORIGINAL || broken;
    const result = await node.request(
      "POST",
      path + "/_bulk",
      bulkBody([doc]).replace('"version_type":"external"', '"version_type":"external_gte"'),
    );
    if (result.errors || result.items[0].index.status !== 200) throw Error();
    console.log(JSON.stringify({ hash }));
  } finally {
    await node.close();
  }
}

async function changeDocument(c, id, hash = "") {
  assert(c.s.disposable && c.s.profile === "search" && c.s.mode === "helm");
  assert.match(id, /^[a-f0-9-]{36}$/);
  const result = await job(c, "search-import", {
    image: "search-tools",
    command: ["node", "-e", `(${replaceHash.toString()})().catch(()=>process.exitCode=1)`],
    env: [
      { name: "LOT", value: id },
      { name: "ORIGINAL", value: hash },
    ],
    volumes: [{ name: "ca", secret: { secretName: "tf-ca" } }],
    mounts: [{ name: "ca", mountPath: "/tls", readOnly: true }],
  });

  assert.match(result.hash, /^[a-f0-9]{64}$/);

  return result.hash;
}

async function settled(c, id) {
  assert.match(id, /^[a-f0-9-]{36}$/);
  await until(
    "Сделка, проводка и освобождение резерва",
    async () => {
      const row = await inspectDb(
        c,
        `
      SELECT json_build_object(
        'sales', (SELECT count(*) FROM deals WHERE auction_id = '${id}'),
        'settle', (
          SELECT count(*) FROM journal_transactions
          WHERE auction_id = '${id}'
            AND kind = 'SETTLE'
        ),
        'held', (
          SELECT count(*) FROM holds
          WHERE auction_id = '${id}'
            AND status = 'ACTIVE'
        ),
        'bids', (SELECT count(*) FROM bids WHERE auction_id = '${id}')
      );
    `,
      );
      if (row.sales !== 1) return false;
      assert.deepEqual(row, { sales: 1, settle: 1, held: 0, bids: 3 });

      return true;
    },
    180,
    3000,
  );
}

async function block(c, source, target) {
  await assert.rejects(rollback(c), /Не подтверждены факты и позиции search g0001/);
  assert.equal(revision(c), source.revision);
  assert.deepEqual(c.s.release, source);
  assert.deepEqual(c.s.previous, target);
  assert.equal(c.s.transition, undefined);
  checkImages(c, source);
  assert.equal(c.s.engine, "opensearch");
}

// Запускается отдельным процессом. Авторизация передаётся только по stdin.
async function interrupt() {
  const c = open();

  assert(c.s.disposable && c.s.profile === "search" && c.s.mode === "helm");
  const helm = c.helm;

  c.helm = (args, opts) => {
    if (args[0] !== "rollback") return helm(args, opts);
    assert.equal(c.s.transition.action, "rollback");
    run(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
      import { readFileSync } from "node:fs";
      const {origin,lot,first} = JSON.parse(readFileSync(0,"utf8"));
      const result = await fetch(origin + "/api/v1" + lot + "/bids", {
        method:"POST", redirect:"error", signal:AbortSignal.timeout(8000),
        headers:{...first, Origin:origin, "Content-Type":"application/json", "Idempotency-Key":crypto.randomUUID()},
        body:JSON.stringify({amountMinor:"11000000"})
      });
      if (result.status !== 201) throw Error("BID_FAILED");
    `,
      ],
      { quiet: true, input: readFileSync(0) },
    );
    helm(args, opts);
    process.exit(75);
  };

  await rollback(c);
}

export async function projectionRollback(c, session, positions) {
  c.guard();
  assert(c.s.disposable && c.s.profile === "search" && c.s.mode === "helm");
  const { release: source, previous: target } = structuredClone(c.s);

  assert.notEqual(target.tag, source.tag);
  const { request, lot, first, auctionId } = session;
  const scale = (replicas) =>
    c.kube(["scale", "deployment/search-indexer", `--replicas=${replicas}`]);

  scale(0);

  try {
    await until(
      "Остановка индексатора",
      () => !c.get("pods", "-l", "app=search-indexer").items.length,
      60,
    );
    await (await request(lot + "/bids", first, { amountMinor: "11000000" }, 201)).json();
    await until("Отставание индекса", async () =>
      (await positions(c)).search.some(
        (p) => p.committed !== null && BigInt(p.offset) > BigInt(p.committed),
      ),
    );
    await block(c, source, target);
  } finally {
    scale(1);
  }

  await settled(c, auctionId);
  await verifyProjection(c, source, "search");
  const hash = await changeDocument(c, auctionId);

  try {
    assert((await positions(c)).search.every((p) => p.committed === p.offset));
    await block(c, source, target);
  } finally {
    await changeDocument(c, auctionId, hash);
  }

  await verifyProjection(c, source, "search");
  const before = await history(c);
  const offsets = (await positions(c)).search;
  let next;

  await round(base(c), await demo(c), {
    engine: "opensearch",
    afterBids(ctx) {
      next = ctx;
    },
  });
  const key = basename(c.dir).slice(".env.tf-kind-".length);
  const env = { TF_KIND: key };

  assert.throws(
    () =>
      run(process.execPath, ["deploy/tests/projection-rollback.mjs"], {
        env,
        quiet: true,
        timeout: 700000,
        input: JSON.stringify({ origin: base(c), lot: next.lot, first: next.first }),
      }),
    /:\s*75\b/,
  );
  const interrupted = open(key);

  assert.equal(interrupted.s.transition.action, "rollback");
  assert.equal(revision(interrupted), source.revision + 1);
  const state = () => readFileSync(`${interrupted.dir}/state.json`, "utf8");
  const saved = state();

  for (let i = 0; i < 2; i++) {
    const current = JSON.parse(
      run(process.execPath, ["deploy/scripts/manage.mjs", "status"], { env, quiet: true }),
    );

    assert.equal(current.helm.status, "deployed");
    assert.equal(current.helm.revision, source.revision + 1);
    assert.equal(current.helm.tag, target.tag);
    assert.equal(current.accepted.tag, source.tag);
    assert.equal(current.recovery.id, interrupted.s.transition.id);
    assert(state() === saved);
  }

  checkImages(interrupted, target);
  run(process.execPath, ["deploy/scripts/manage.mjs", "rollback"], { env, timeout: 700000 });
  const resumed = open(key);

  assert.equal(revision(resumed), source.revision + 1);
  assert.equal(resumed.s.transition, undefined);
  assert.equal(resumed.s.release.tag, target.tag);
  assert.equal(resumed.s.previous.tag, source.tag);
  checkImages(resumed, resumed.s.release);
  await settled(resumed, next.auctionId);
  await verifyProjection(resumed, resumed.s.release, "search");
  const current = (await positions(resumed)).search;

  for (const p of offsets) {
    const q = current.find((x) => x.topic === p.topic && x.partition === p.partition);

    assert(
      q && q.id === p.id && q.committed === q.offset && BigInt(q.committed) >= BigInt(p.committed),
    );
  }

  const after = await history(resumed);

  assert.equal(after.settlements, before.settlements + 1);
  assert.equal(after.bids, before.bids + 3);
  assert(before.deals.every((d) => after.deals.includes(d)));
  await ledger(resumed);
  console.log("TF-CHECK deploy/tests/projection-rollback.mjs#projectionRollback");
}

if (import.meta.main) await interrupt();
