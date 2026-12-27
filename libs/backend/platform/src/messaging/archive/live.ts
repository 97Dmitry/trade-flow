import { setTimeout as delay } from "node:timers/promises";
import type { Client } from "pg";
import { channels, groupLag, partitionVector, validateVector, type Position } from "../kafka";
import type { Projection } from "./export";

type Group = { group_name: string; checkpoint: Position[] };
type Fact = {
  id: string;
  stream: "auctions" | "settlements" | "search-documents";
  key: string;
  seq: string;
  last: string;
};

export function streams(consumer: Projection) {
  return consumer === "analytics" ? ["auctions", "settlements"] : ["search-documents"];
}

export async function healthy(db: Client, groups: Group[]) {
  const open = await db.query(
    `
    SELECT 1
    FROM quarantine_cases
    WHERE group_name = ANY ($1)
      AND reconciled_at IS NULL
    LIMIT 1
  `,
    [groups.map((g) => g.group_name)],
  );
  if (open.rowCount) throw Error("OPEN_QUARANTINE");
}

// Один и тот же снимок с торговым эталоном. FULL JOIN обнаруживает также
// полностью пропавший ключ или поток без соответствующего счётчика.
export async function requiredFacts(db: Client, consumer: Projection) {
  const { rows } = await db.query<Fact>(
    `
    SELECT e.event_id AS id, stream, partition_key AS key,
      e.stream_seq::text AS seq, s.last_seq::text AS last
    FROM integration_events e
    FULL JOIN event_sequences s USING (stream, partition_key)
    WHERE stream = ANY ($1)
    ORDER BY stream, partition_key, e.stream_seq
  `,
    [streams(consumer)],
  );

  for (const [i, row] of rows.entries()) {
    const same = (r?: Fact) => r?.stream === row.stream && r.key === row.key;
    const previous = same(rows[i - 1]) ? BigInt(rows[i - 1].seq) : 0n;
    if (
      !row.id ||
      !row.last ||
      BigInt(row.seq) !== previous + 1n ||
      (!same(rows[i + 1]) && row.seq !== row.last)
    )
      throw Error("MISSING_PREDECESSOR");
  }

  return rows;
}

type Admin = Parameters<typeof groupLag>[0];

// Для каждой партиции двигаем нижнюю границу только по известным фактам
// и по одному замеру прежней группы. Конец растущего топика не является целью.
export async function liveBoundary(
  db: Client,
  admin: Admin,
  groups: Group[],
  group: string,
  initial: Position[],
  facts: Fact[],
  deadline: number,
) {
  const topics = [...new Set(initial.map((p) => p.topic))];
  const target = initial.map((p) => ({ ...p }));
  const last = new Map(groups.map((run) => [run.group_name, run.checkpoint]));

  const wait = async () => {
    if (Date.now() >= deadline) throw Error("PROJECTION_BEHIND");
    await delay(100);
  };

  function advance(topic: string, partition: number, offset: bigint) {
    const p = target.find((v) => v.topic === topic && v.partition === partition);
    if (!p) throw Error("PARTITIONS_CHANGED");
    if (BigInt(p.offset) < offset) p.offset = String(offset);
  }

  const pending = new Map(facts.map((f) => [f.id, f]));
  const acks = new Map<string, { partition: number; offset: bigint }>();

  while (pending.size) {
    const { rows } = await db.query(
      `
      SELECT event_id, status, kafka_partition, kafka_offset::text
      FROM event_deliveries
      WHERE destination = 'kafka'
        AND event_id = ANY ($1)
    `,
      [[...pending.keys()]],
    );
    if (rows.length !== pending.size) throw Error("MISSING_DELIVERY");

    for (const r of rows) {
      if (r.status !== "published") continue;

      const f = pending.get(r.event_id)!;
      const offset = BigInt(r.kafka_offset);

      advance(channels(f.stream).topic, r.kafka_partition, offset + 1n);
      acks.set(f.id, { partition: r.kafka_partition, offset });
      pending.delete(f.id);
    }

    if (pending.size) await wait();
  }

  for (const [i, f] of facts.entries()) {
    if (f.seq === "1") continue;

    const a = acks.get(facts[i - 1].id)!;
    const b = acks.get(f.id)!;
    if (a.partition !== b.partition || a.offset >= b.offset) throw Error("PUBLICATION_ORDER");
  }

  async function sample(name: string) {
    const offsets = await groupLag(admin, name, target);
    const vector = offsets.map(({ topic, id, partition, first, committed }) => {
      if (committed === null) throw Error("MISSING_OFFSET");

      return { topic, id, partition, first, offset: committed };
    });

    validateVector(last.get(name)!, vector);
    last.set(name, vector);

    return vector;
  }

  async function confirm(catchUp: boolean) {
    for (const g of groups) {
      if (g.group_name === group) continue;

      const previous = await sample(g.group_name);
      if (catchUp) for (const p of previous) advance(p.topic, p.partition, BigInt(p.offset));
    }

    for (;;) {
      if (Date.now() >= deadline) throw Error("PROJECTION_BEHIND");

      const applied = await sample(group);
      const now = await partitionVector(admin, topics);

      validateVector(initial, now);
      validateVector(target, now);

      for (const g of groups) {
        validateVector(g.checkpoint, now);
        validateVector(last.get(g.group_name)!, now);
      }

      await healthy(db, groups);
      if (applied.every((p, i) => BigInt(p.offset) >= BigInt(target[i].offset))) return;
      if (!catchUp) throw Error("GENERATION_REGRESSION");
      await wait();
    }
  }

  return { target, confirm };
}
