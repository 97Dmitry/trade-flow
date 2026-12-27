import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { open } from "../scripts/cluster.mjs";
import { base, up, down, deploy } from "../scripts/release.mjs";
import { verifiedBackup } from "../scripts/backup.mjs";
import { sha } from "../scripts/local.mjs";
import { demo, ledger, job } from "../scripts/jobs.mjs";
import { projections, verifyProjection } from "../scripts/projections.mjs";
import { report } from "../scripts/report.mjs";
import { round } from "../../scripts/lib/round.mjs";
import { history, inspectDb, isolated, preserved, until } from "./support.mjs";
import { storage } from "./resume.mjs";
import { telemetry } from "./network.mjs";
import { projectionRollback } from "./projection-rollback.mjs";

const extended = ["events", "analytics", "search", "full"];

// Тело одноразовой Job. Идентификатор берём из ответа API; публикуем ровно
// сохранённое событие, не меняя ни его идентичность, ни состояние доставки.
async function repeatRecorded() {
  const local = require("node:module").createRequire("/app/apps/cli/package.json");
  const { Client } = local("pg");
  const { kafkaProducer, brokerAccess } = local("@tradeflow/platform");
  const db = new Client({ connectionString: process.env.RELAY_DATABASE_URL });

  await db.connect();
  let row;

  try {
    await db.query("BEGIN READ ONLY");
    const result = await db.query(
      `
        SELECT e.payload, e.partition_key, d.kafka_offset, d.kafka_partition
        FROM integration_events e
        JOIN event_deliveries d USING (event_id)
        WHERE stream = 'notifications'
          AND e.payload -> 'data' ->> 'notificationId' = $1
          AND d.destination = 'kafka'
          AND d.status = 'published'
      `,
      [process.env.NOTICE],
    );
    if (result.rowCount !== 1) throw Error("NO_PUBLICATION");
    row = result.rows[0];
    await db.query("COMMIT");
  } finally {
    await db.end();
  }

  const client = kafkaProducer(brokerAccess("relay"));

  try {
    const ack = await client.send({
      messages: [
        {
          topic: "tradeflow.notifications.v1",
          key: Buffer.from(row.partition_key),
          value: Buffer.from(JSON.stringify(row.payload)),
          headers: new Map([[Buffer.from("schemaVersion"), Buffer.from("1")]]),
        },
      ],
    });
    const [record] = ack.offsets;

    console.log(
      JSON.stringify({
        samePartition: record.partition === row.kafka_partition,
        later: record.offset > BigInt(row.kafka_offset),
      }),
    );
  } finally {
    await client.close();
  }
}

function duplicates(c) {
  const get = `fetch('http://127.0.0.1:9091/metrics',{headers:{authorization:'Bearer '+process.env.METRICS_TOKEN}})
    .then(async r=>{if(!r.ok)throw Error();const s=await r.text();
      console.log(s.match(/^tf_notification_delivery_total\\{result="duplicate"\\} (\\d+)$/m)?.[1]??'0')})`;
  const raw = c.kube(["exec", "deployment/notifications-delivery", "--", "node", "-e", get], {
    quiet: true,
  });

  assert(/^\d+$/.test(raw));

  return Number(raw);
}

async function notificationReplay(c, { get, auctionId, first }) {
  assert(c.s.mode === "helm" && c.s.disposable && extended.includes(c.s.profile));
  const notices = async () =>
    (await get("/notifications")).items.filter(
      (n) => n.resourceId === auctionId && n.kind === "OUTBID",
    );
  const list = await notices();

  assert.equal(list.length, 1);
  const id = list[0].id;

  assert.match(id, /^[0-9a-f-]{36}$/);
  const delivered = () =>
    inspectDb(
      c,
      `
        SELECT
          json_build_object(
            'copies',
            count(*),
            'sent',
            count(*) FILTER (WHERE status = 'delivered'),
            'attempts',
            sum(attempts)
          )
        FROM notification_delivery.inbox
        WHERE notification_id = '${id}';
      `,
    );
  const initial = await until("Доставка OUTBID", async () => {
    const row = await delivered();

    return row.sent === 1 && row;
  });

  assert.equal(initial.copies, 1);
  const r = await fetch(base(c) + "/api/v1/notifications/" + id + "/read", {
    method: "PATCH",
    redirect: "error",
    headers: { ...first, Origin: base(c) },
    signal: AbortSignal.timeout(8000),
  });

  assert.equal(r.status, 200);
  await r.body?.cancel();
  const read = await notices();

  assert(read[0].readAt);
  const count = duplicates(c);
  const receipt = await job(c, "operator", {
    credentials: null,
    command: ["node", "-e", `(${repeatRecorded.toString()})().catch(()=>process.exitCode=1)`],
    env: [
      { name: "NOTICE", value: id },
      { name: "KAFKA_BROKERS", value: "kafka:9092" },
      ...["RELAY_DATABASE_URL", "KAFKA_USERNAME", "KAFKA_PASSWORD"].map((name) => ({
        name,
        valueFrom: { secretKeyRef: { name: "tf-relay", key: name } },
      })),
    ],
  });

  assert.deepEqual(receipt, { samePartition: true, later: true });
  await until("Повтор потреблён через Kafka", () => duplicates(c) === count + 1);
  assert.deepEqual(await delivered(), initial);
  assert.deepEqual(await notices(), read);
  assert(!(await get("/notifications?unread=true")).items.some((n) => n.id === id));
}

// Job имеет только Kafka DESCRIBE. Включаем пустые разделы и каналы повтора:
// проверка одной суммы смещений не обнаружила бы пересоздания топика.
async function inspectOffsets() {
  const local = require("node:module").createRequire("/app/apps/cli/package.json");
  const { kafkaAdmin, brokerAccess, consumers, channels, partitionVector, groupLag } =
    local("@tradeflow/platform");
  const admin = kafkaAdmin(brokerAccess("inspector"));

  try {
    const result = {};

    for (const name of new Set(Object.values(consumers))) {
      const group = "tf.local." + name + "." + (name === "notifications" ? "live" : "g0001");
      const topics = Object.keys(consumers)
        .filter((s) => consumers[s] === name)
        .flatMap((s) => [channels(s).topic, channels(s).recovery]);

      result[name] = await groupLag(admin, group, await partitionVector(admin, topics));
    }

    console.log(JSON.stringify(result));
  } finally {
    await admin.close();
  }
}

function positionsOf(c) {
  return job(c, "operator", {
    credentials: "inspector",
    command: ["node", "-e", `(${inspectOffsets.toString()})().catch(()=>process.exitCode=1)`],
  });
}

async function checkpoint(c) {
  const meta = c.kube(["exec", "kafka-0", "--", "cat", "/var/lib/kafka/data/meta.properties"], {
    quiet: true,
  });
  const clusterId = meta.match(/^cluster\.id=([\w-]+)$/m)?.[1];

  assert(clusterId, "Отсутствует cluster.id в каталоге данных Kafka");
  const positions = await positionsOf(c);

  for (const [name, expected] of Object.entries({ analytics: 24, search: 12, notifications: 6 })) {
    const vector = positions[name];

    assert.equal(vector.length, expected);
    assert(
      vector.some((p) => BigInt(p.offset) > 0n),
      name + " не обработал события",
    );

    for (const p of vector) {
      assert(p.id);
      if (p.offset === "0" && p.committed === null && name === "notifications") continue;
      assert.equal(p.committed, p.offset, name + " не догнал " + p.topic + ":" + p.partition);
    }
  }

  const volumes = Object.fromEntries(
    ["postgres", "kafka", "clickhouse", "opensearch"].map((name) => [name, storage(c, name)]),
  );

  return {
    volumes,
    cluster: sha(clusterId),
    positions,
    redis: c.get("pod", "redis-0").metadata.uid,
  };
}

async function resumeFull(c, { auctionId, endsAt }) {
  assert(c.s.profile === "full" && c.s.mode === "helm" && c.s.disposable && !c.s.paused);
  assert.match(auctionId, /^[a-f0-9-]{36}$/);
  assert(Number.isFinite(endsAt) && endsAt < Date.now() + 180000);
  await delay(Math.max(0, endsAt - Date.now()));
  await until(
    "Расчёт лота и публикация всех событий",
    async () => {
      const row = await inspectDb(
        c,
        `
          SELECT
            json_build_object(
              'sales',
              (
                SELECT count(*)
                FROM deals
                WHERE auction_id = '${auctionId}'
              ),
              'settled',
              (
                SELECT count(*)
                FROM journal_transactions
                WHERE kind = 'SETTLE'
                  AND auction_id = '${auctionId}'
              ),
              'pending',
              (
                SELECT count(*)
                FROM event_deliveries
                WHERE destination = 'kafka'
                  AND status <> 'published'
              )
            );
        `,
      );

      return row.sales === 1 && row.settled === 1 && row.pending === 0;
    },
    90,
    1500,
  );
  const before = await history(c);

  const verify = async () => {
    const analytics = await verifyProjection(c, c.s.release, "analytics");
    const search = await verifyProjection(c, c.s.release, "search");

    assert.equal(analytics.bids, before.bids);
    assert.equal(analytics.deals, before.settlements);
    assert.equal(search.documents, analytics.lots);
    assert.equal(search.visible, 0);

    return { analytics, search };
  };

  const projectionsBefore = await verify();
  if (c.s.observability) await telemetry(c);

  const snapshot = await verifiedBackup(c);

  assert.equal(snapshot.metadata.settlements, before.settlements);
  const saved = await checkpoint(c);

  down(c, false);
  await until(
    "Остановка всех хранилищ",
    () => !c.get("pods", "-l", "tradeflow.local/tier=data").items.length,
    90,
  );
  await up(c);
  const current = await checkpoint(c);

  assert.notEqual(current.redis, saved.redis);
  assert.equal(current.cluster, saved.cluster, "Изменился KRaft cluster.id");
  assert.deepEqual(
    current.positions,
    saved.positions,
    "Изменились позиции или идентификаторы топиков",
  );

  for (const [role, pvc] of Object.entries(saved.volumes)) {
    const next = current.volumes[role];

    assert.notEqual(next.pod, pvc.pod);
    assert.equal(next.claim, pvc.claim);
    assert.equal(next.volume, pvc.volume);
  }

  preserved(before, await history(c));
  assert.deepEqual(await verify(), projectionsBefore);
  await ledger(c);
  console.log(
    JSON.stringify({
      resumed: "full",
      verified: projectionsBefore,
      volumes: Object.keys(saved.volumes),
      recreatedRedis: true,
      stableKRaft: true,
      offsets: Object.values(saved.positions).flat().length,
      settlements: before.settlements,
      ledger: true,
    }),
  );
  report(c, "resumed");
}

async function checkProfile(c) {
  c.guard();
  const { profile, mode, disposable } = c.s;

  assert(disposable && mode === "helm" && extended.includes(profile));
  if (!c.s.release) await up(c);
  assert(!c.s.paused);
  if (profile === "search") await deploy(c);

  const names = projections(profile);
  const engine = names.includes("search") ? "opensearch" : "postgres";
  const analytics = names.includes("analytics");

  assert.equal(c.s.engine ?? "postgres", engine);
  assert.equal(c.s.analytics ?? false, analytics);
  let session;
  const sale = await round(base(c), await demo(c), {
    analytics,
    engine,
    afterBids(ctx, current) {
      session = { ...ctx, endsAt: Date.parse(current.endsAt) };
    },
  });

  assert.equal(sale.source, engine);
  assert.equal(sale.version, 4);
  await notificationReplay(c, session);
  const checks = {};

  for (const name of names) {
    const result = await verifyProjection(c, c.s.release, name);
    if (name === "analytics") assert(result.bids >= 2 && result.lots >= 1);
    else assert(result.visible >= 1 && result.documents >= 1);
    checks[name] = result;
  }

  await ledger(c);
  report(c, "round");
  console.log(
    JSON.stringify({
      profile,
      ...sale,
      checks,
      duplicates: 1,
      notices: 1,
      readPreserved: true,
      ledger: true,
    }),
  );
  if (profile === "full") await resumeFull(c, session);
  if (profile === "search") await projectionRollback(c, session, positionsOf);

  return profile;
}

// KUBE-10: отдельный путь --existing нужен для диагностики, он не даёт
// свидетельство прохождения всех четырёх профилей.
export async function profileRounds() {
  const completed = [];
  for (const name of extended)
    completed.push(await isolated(name, { observability: name === "full" }, checkProfile));
  assert.deepEqual(completed, ["events", "analytics", "search", "full"]);
  console.log("TF-CHECK deploy/tests/profiles.mjs#profileRounds");
}

if (import.meta.main) {
  if (process.argv.length === 3 && process.argv[2] === "--existing" && process.env.TF_KIND)
    await checkProfile(open());
  else {
    assert.equal(process.argv.length, 2);
    await profileRounds();
  }
}
