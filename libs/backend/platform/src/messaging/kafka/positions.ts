import type { Admin } from "@platformatic/kafka";

export type Position = {
  topic: string;
  id: string;
  partition: number;
  first: string;
  offset: string;
};

export async function partitionVector(admin: Admin, names: string[]): Promise<Position[]> {
  if (!names.length || names.length !== new Set(names).size) throw Error("Invalid stream list");

  const metadata = await admin.metadata({ topics: names, forceUpdate: true });
  const list = (timestamp: bigint) =>
    admin.listOffsets({
      topics: names.map((name) => {
        const info = metadata.topics.get(name);
        if (!info?.id || !info.partitionsCount) throw Error("TOPIC_UNAVAILABLE");

        return {
          name,
          partitions: info.partitions.map((_, partitionIndex) => ({ partitionIndex, timestamp })),
        };
      }),
    });
  const [earliest, latest] = await Promise.all([list(-2n), list(-1n)]);
  const after = await admin.metadata({ topics: names, forceUpdate: true });

  return names.flatMap((topic) => {
    const info = metadata.topics.get(topic)!;
    if (after.topics.get(topic)?.id !== info.id) throw Error("TOPIC_RECREATED");
    if (after.topics.get(topic)?.partitionsCount !== info.partitionsCount)
      throw Error("PARTITIONS_CHANGED");

    return info.partitions.map((_, partition) => {
      function lookup(vector: typeof latest) {
        const entry = vector
          .find((t) => t.name === topic)
          ?.partitions.find((p) => p.partitionIndex === partition);
        if (!entry || entry.offset < 0n) throw Error("MISSING_OFFSET");

        return String(entry.offset);
      }

      return { topic, id: info.id, partition, first: lookup(earliest), offset: lookup(latest) };
    });
  });
}

function compare(
  start: Position[],
  live: Position[],
  read: boolean,
  regression = "GENERATION_REGRESSION",
) {
  if (!start.length || start.length !== live.length) throw Error("PARTITIONS_CHANGED");

  const remaining = new Map(live.map((p) => [`${p.topic}:${p.partition}`, p]));

  for (const saved of start) {
    const key = `${saved.topic}:${saved.partition}`;
    const p = remaining.get(key);
    if (!p) throw Error("PARTITIONS_CHANGED");
    remaining.delete(key);
    if (!p.id || p.id !== saved.id) throw Error("TOPIC_RECREATED");
    for (const value of [saved.offset, p.first, p.offset])
      if (typeof value !== "string" || !/^(0|[1-9]\d*)$/.test(value)) throw Error("INVALID_OFFSET");
    if (read && (BigInt(saved.offset) < BigInt(p.first) || BigInt(saved.offset) > BigInt(p.offset)))
      throw Error(`RANGE_LOST ${key} next=${saved.offset} range=[${p.first},${p.offset}]`);
    if (BigInt(saved.offset) > BigInt(p.offset)) throw Error(`${regression} ${key}`);
  }
}

export function validateVector(start: Position[], live: Position[]) {
  compare(start, live, true);
}

// Эта отметка не используется как seek: запись уже обработана.
export function validateHistory(previous: Position[], current: Position[]) {
  compare(previous, current, false);
}

export function validateProgress(
  history: Position[],
  positions: Awaited<ReturnType<typeof groupLag>>,
  live: Position[],
  proof: Position[],
) {
  validateHistory(history, live);
  const next = positions.map(({ topic, id, partition, first, committed }) => {
    const now = live.find((p) => p.topic === topic && p.partition === partition);
    if (committed === null && (now?.first !== "0" || now.offset !== "0"))
      throw Error(`MISSING_OFFSET ${topic}:${partition}`);

    return { topic, id, partition, first, offset: committed ?? "0" };
  });

  validateVector(next, live);
  validateHistory(history, next);
  compare(next, proof, false, "UNPROVEN_PROGRESS");
  validateHistory(proof, live);

  return next;
}

// Только для вывода A из эксплуатации. Утрата следующей записи и недоказанный
// уже прочитанный префикс — разные основания. Ни одно не разрешает seek.
export function replacementRanges(
  history: Position[],
  positions: Awaited<ReturnType<typeof groupLag>>,
  proof: Position[],
  start: Position[],
  generation: string,
) {
  validateHistory(history, proof);
  validateHistory(proof, positions);
  validateHistory(start, positions);
  const next = positions.map((p) => {
    if (p.committed === null && (p.first !== "0" || p.offset !== "0"))
      throw Error(`MISSING_OFFSET ${p.topic}:${p.partition}`);

    return { ...p, offset: p.committed ?? "0" };
  });

  validateHistory(history, next);
  const lost = [];
  const progress = [];

  for (const [i, p] of positions.entries()) {
    const { topic, id, partition, first, offset: end } = p;
    const committed = next[i].offset;
    if (BigInt(committed) > BigInt(end) || BigInt(first) > BigInt(end))
      throw Error(`RANGE_LOST ${topic}:${partition} next=${committed} range=[${first},${end}]`);

    const same = (v: Position) => v.topic === topic && v.partition === partition;
    const snapshot = start.find(same)!.offset;
    const applied = proof.find(same)!.offset;

    if (BigInt(committed) < BigInt(first)) {
      if (BigInt(snapshot) < BigInt(first)) throw Error("FRESH_SNAPSHOT_REQUIRED");
      lost.push({ topic, id, partition, next: committed, first });
    } else if (BigInt(applied) < BigInt(committed)) {
      if (BigInt(snapshot) < BigInt(committed)) throw Error("FRESH_SNAPSHOT_REQUIRED");
      progress.push({ topic, id, partition, generation, applied, committed, first, end });
    }
  }

  return { lost, progress };
}

export async function groupLag(admin: Admin, groupId: string, target: Position[]) {
  const groups = await admin.listConsumerGroupOffsets({ groups: [groupId] });
  const topics = groups.find((g) => g.groupId === groupId)?.topics;

  return target.map((p) => {
    const offset = topics
      ?.find((t) => t.name === p.topic)
      ?.partitions.find((part) => part.partitionIndex === p.partition)?.committedOffset;
    const value = offset !== undefined && offset >= 0n ? offset : null;

    return {
      ...p,
      committed: value?.toString() ?? null,
      lag:
        value === null ? null : String(value >= BigInt(p.offset) ? 0n : BigInt(p.offset) - value),
    };
  });
}

// A fresh subscription with no commit starts at zero. A missing range cannot
// be reported as an empty queue. Keep the exact value until the metrics sink.
export function pendingRecords(positions: Awaited<ReturnType<typeof groupLag>>) {
  if (!positions.length) return null;

  let pending = 0n;

  for (const p of positions) {
    const committed = BigInt(p.committed ?? 0);
    if (committed < BigInt(p.first) || committed > BigInt(p.offset)) return null;
    pending += BigInt(p.offset) - committed;
  }

  return String(pending);
}

// Никогда не устанавливаем позиции существующей группы. Для отката сохраняется
// её прежняя позиция и прежнее имя.
export async function startGeneration(admin: Admin, groupId: string, saved: Position[]) {
  const names = [...new Set(saved.map((p) => p.topic))];

  validateVector(saved, await partitionVector(admin, names));
  if ((await groupLag(admin, groupId, saved)).some((p) => p.committed !== null))
    throw Error("GROUP_IN_USE");
  await admin.alterConsumerGroupOffsets({
    groupId,
    topics: names.map((name) => ({
      name,
      partitionOffsets: saved
        .filter((p) => p.topic === name)
        .map((p) => ({ partition: p.partition, offset: BigInt(p.offset) })),
    })),
  });
  if ((await groupLag(admin, groupId, saved)).some((p) => p.committed !== p.offset))
    throw Error("INCOMPLETE_START_VECTOR");
}
