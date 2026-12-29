import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Client } from "pg";
import { routing, validateEvent } from "@tradeflow/contracts/events";
import {
  groupLag,
  identifier,
  incidentDigest,
  partitionVector,
  replacementRanges,
  validateHistory,
  type Position,
} from "../kafka";
import type { Projection } from "./export";
import { physical, type SearchSwitch } from "./search-switch";
import { appliedProgress, healthy, streams } from "./live";
import { appendRevision, checkSwitch, currentPlan, describeRevision } from "./revision";

export type Replacement = {
  action: "preview" | "apply" | "abandon" | "revise";
  id: string;
  hash?: string;
};

type Run = {
  group_name: string;
  generation: string;
  manifest_hash: string;
  start_vector: Position[];
  checkpoint: Position[];
  state: string;
  imported: boolean;
};

// Запись из DLQ сама по себе не доказывает, что результат восстановим.
// Отдельно проверяем неизменяемый журнал и полную проекцию B из того же источника.
async function incidents(db: Client, consumer: Projection, group: string, current: Position[]) {
  const { rows } = await db.query(
    `
      SELECT q.*, e.payload, e.stream, e.partition_key, e.business_ref, e.aggregate_id,
        e.aggregate_version::text, a.version::text AS version
      FROM quarantine_cases q
      LEFT JOIN integration_events e ON e.event_id = q.event_id
      LEFT JOIN auctions a ON a.id = e.aggregate_id
      WHERE q.group_name = $1 AND q.reconciled_at IS NULL AND q.replaced_by IS NULL
      ORDER BY q.case_id
    `,
    [group],
  );

  return rows.map((q) => {
    const legacy = q.reason === "INVALID_EVENT" && consumer === "analytics";
    if (q.reason === "UNSUPPORTED_VERSION" || (q.reason === "INVALID_EVENT" && !legacy))
      throw Error("REDRIVE_REQUIRED");
    if (
      !q.dlq_at ||
      q.sent_at ||
      q.applied_at ||
      q.consumer !== consumer ||
      (!legacy && !["CONFLICT", "WRONG_CHANNEL"].includes(q.reason)) ||
      q.digest !== incidentDigest(q.raw_key, q.raw_value, q.raw_headers) ||
      !current.some(
        (p) => p.topic === q.topic && p.id === q.topic_id && p.partition === q.partition_no,
      )
    )
      throw Error("INVALID_INCIDENT");

    if (
      legacy &&
      q.payload &&
      q.topic === `tradeflow.${q.stream}.v1` &&
      q.raw_key?.equals(Buffer.from(q.partition_key))
    )
      throw Error("REDRIVE_REQUIRED");

    try {
      const body = JSON.parse(q.raw_value.toString("utf8"));
      const raw = validateEvent(body);
      const fact = validateEvent(q.payload);
      const route = routing(fact);
      if (
        !q.version ||
        BigInt(q.version) < BigInt(fact.aggregateVersion) ||
        fact.auctionId !== q.aggregate_id ||
        fact.aggregateVersion !== q.aggregate_version ||
        fact.eventId !== q.event_id ||
        route.stream !== q.stream ||
        route.partitionKey !== q.partition_key ||
        route.businessRef !== q.business_ref ||
        (legacy &&
          (!isDeepStrictEqual(body, q.payload) ||
            !streams(consumer).some((s) => q.topic === `tradeflow.${s}.v1`))) ||
        raw.eventId !== fact.eventId ||
        raw.auctionId !== fact.auctionId ||
        raw.aggregateVersion !== fact.aggregateVersion ||
        raw.eventType !== fact.eventType ||
        !streams(consumer).includes(q.stream)
      )
        throw Error();
    } catch {
      throw Error("UNPROVEN_SOURCE");
    }

    return {
      id: q.case_id as string,
      reason: legacy ? "WRONG_CHANNEL" : (q.reason as string),
      ...(legacy ? { recordedReason: "INVALID_EVENT" } : {}),
      digest: q.digest as string,
      event: q.event_id as string,
      topic: q.topic_id as string,
      partition: q.partition_no as number,
      offset: String(q.record_offset),
      fact: createHash("sha256").update(JSON.stringify(q.payload)).digest("hex"),
    };
  });
}

// Под сессионной блокировкой конкретной проекции. Исторический план остаётся
// неизменным, повтор может подтвердить более позднюю границу того же журнала.
export async function replacement(
  db: Client,
  consumer: Projection,
  request: Replacement,
  target: Run,
  source: Run | undefined,
  move?: SearchSwitch,
) {
  const { id, action, hash } = request;
  const revise = action === "revise";
  if (
    !identifier.test(id) ||
    !["preview", "apply", "abandon", "revise"].includes(action) ||
    (revise && (consumer !== "search" || !move?.from || move.id !== id)) ||
    ((action !== "preview" || hash !== undefined) && !/^[0-9a-f]{64}$/.test(hash ?? "")) ||
    (move?.id && move.id !== id)
  )
    throw Error("INVALID_REPLACEMENT");

  const saved = await currentPlan(db, id);
  if (
    (!saved && (action !== "preview" || hash !== undefined)) ||
    (saved &&
      (!saved.owned ||
        saved.consumer !== consumer ||
        saved.target_group !== target.group_name ||
        (move?.from !== undefined &&
          move.from !== saved.source_group.split(".").at(-1) &&
          !(saved.phase === "committed" && move.from === target.generation))))
  )
    throw Error("FOREIGN_REPLACEMENT");

  const recoverRevision = revise && saved?.previous_hash === hash;

  if (hash !== undefined && hash !== saved.plan_hash && !recoverRevision) {
    const stale = await db.query(
      `SELECT 1 FROM projection_revisions WHERE operation_id = $1 AND previous_hash = $2`,
      [id, hash],
    );

    throw Error(stale.rowCount ? "PLAN_CHANGED" : "FOREIGN_REPLACEMENT");
  }

  if (saved?.phase === "committed") {
    if (action !== "apply") throw Error("EFFECT_POSSIBLE");
    if (target.state !== "active" || (saved.committed_hash ?? saved.plan_hash) !== hash)
      throw Error("GENERATION_MOVED");
    if (move)
      await checkSwitch(
        db,
        move,
        id,
        saved.source_group.split(".").at(-1),
        target.generation,
        "committed",
      );

    return { done: { id, phase: "committed" } };
  }

  if (
    !source ||
    source.group_name === target.group_name ||
    (saved && saved.source_group !== source.group_name) ||
    (move?.from !== undefined && source.generation !== move.from)
  )
    throw Error("GENERATION_MOVED");

  const from = source.group_name;
  const to = target.group_name;
  const pending = await db.query(
    `SELECT operation_id FROM projection_replacements
     WHERE consumer = $1 AND phase IN ('reviewed', 'moving') AND operation_id <> $2`,
    [consumer, id],
  );
  if (pending.rowCount) throw Error("FOREIGN_REPLACEMENT");

  const effect =
    move &&
    (
      await db.query(
        `SELECT operation_id FROM search_switches WHERE phase <> 'committed' OR operation_id = $1`,
        [id],
      )
    ).rows[0];
  if (effect && (effect.operation_id !== id || saved?.phase !== "moving"))
    throw Error("FOREIGN_SWITCH");
  if (move && !effect && (await move.read()) !== physical(source.generation))
    throw Error("FOREIGN_ALIAS");

  if (revise && move) {
    if (!effect) throw Error("NO_SWITCH_EFFECT");

    const alias = await checkSwitch(db, move, id, source.generation, target.generation, "moving");
    if (recoverRevision)
      return {
        done: describeRevision(
          saved.plan,
          saved.previous_plan,
          saved.plan_hash,
          hash!,
          saved.revision,
          alias,
        ),
      };
  }

  if (action === "abandon") {
    if (effect) throw Error("EFFECT_POSSIBLE");
    await db.query(
      `UPDATE projection_replacements SET phase = 'abandoned'
       WHERE operation_id = $1 AND phase IN ('reviewed', 'moving')`,
      [id],
    );

    return { done: { id, phase: "abandoned" } };
  }

  if (saved && !["reviewed", "moving"].includes(saved.phase)) throw Error("STALE_REPLACEMENT");

  if (
    from !== `tf.local.${consumer}.${source.generation}` ||
    !/^[0-9a-f]{64}$/.test(source.manifest_hash)
  )
    throw Error("ARCHIVE_MISMATCH");
  validateHistory(source.start_vector, source.checkpoint);
  let measured: Awaited<ReturnType<typeof groupLag>>;
  const ranges = async () =>
    replacementRanges(
      source.checkpoint,
      measured,
      await appliedProgress(db, from),
      target.start_vector,
      source.generation,
    );

  const evidence = async (admin: Parameters<typeof groupLag>[0], current: Position[]) => {
    const positions = await groupLag(admin, from, current);
    const live = await partitionVector(admin, [...new Set(current.map((p) => p.topic))]);

    validateHistory(current, live);
    measured = positions.map((p) => ({
      ...p,
      ...live.find((v) => v.topic === p.topic && v.partition === p.partition),
    }));
    const { lost, progress } = await ranges();
    if (progress.length && (!target.imported || target.manifest_hash === source.manifest_hash))
      throw Error("FRESH_SNAPSHOT_REQUIRED");

    const cases = await incidents(db, consumer, from, live);
    if (!lost.length && !progress.length && !cases.length) throw Error("NO_REBUILD_REQUIRED");

    const proof = {
      id,
      from,
      to,
      cases,
      lost,
      ...(progress.length ? { progress } : {}),
      journal: true,
      snapshot: target.manifest_hash,
      start: target.start_vector,
      original: source.manifest_hash,
    };

    if (saved) {
      const same = isDeepStrictEqual({ ...proof, boundary: saved.plan.boundary }, saved.plan);
      if (!same && !revise) throw Error("PLAN_CHANGED");
      if (same && revise) throw Error("PLAN_UNCHANGED");
      if (
        revise &&
        (proof.snapshot !== saved.plan.snapshot ||
          proof.original !== saved.plan.original ||
          !isDeepStrictEqual(proof.start, saved.plan.start))
      )
        throw Error("ARCHIVE_MISMATCH");
    }

    return proof;
  };

  // Никакого сетевого ввода-вывода под блокировкой фиксации инцидентов.
  const recheck = async (proof: Awaited<ReturnType<typeof evidence>>, boundary: Position[]) => {
    if (saved) {
      validateHistory(saved.plan.boundary, boundary);
      const current = await currentPlan(db, id);
      if (
        !current?.owned ||
        current.plan_hash !== saved.plan_hash ||
        current.revision !== saved.revision
      )
        throw Error("PLAN_CHANGED");
    }

    if (!isDeepStrictEqual(proof.cases, await incidents(db, consumer, from, boundary)))
      throw Error("PLAN_CHANGED");

    const { progress } = await ranges();
    if (!progress.length && !proof.cases.length && !proof.lost.length)
      throw Error("NO_REBUILD_REQUIRED");
    if (!isDeepStrictEqual(progress, proof.progress ?? [])) throw Error("PLAN_CHANGED");
  };

  const prepare = async (proof: Awaited<ReturnType<typeof evidence>>, boundary: Position[]) => {
    if (revise && move) {
      const alias = await checkSwitch(
        db,
        move,
        id,
        source.generation,
        target.generation,
        "moving",
        boundary,
      );

      await db.query("BEGIN");
      await db.query("SELECT pg_advisory_xact_lock(hashtext($1), 3)", [consumer]);
      await healthy(db, [target]);
      await recheck(proof, boundary);
      const result = await appendRevision(
        db,
        { ...proof, boundary },
        saved.plan,
        saved.plan_hash,
        saved.revision + 1,
        alias,
      );

      await db.query("COMMIT");

      return result;
    }

    await recheck(proof, boundary);

    if (action === "preview") {
      if (saved) return { ...saved.plan, hash: saved.plan_hash };

      const plan = { ...proof, boundary };
      const json = JSON.stringify(plan);
      const fingerprint = createHash("sha256").update(json).digest("hex");

      await db.query(
        `INSERT INTO projection_replacements
          (operation_id, consumer, source_group, target_group, plan, plan_hash)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, consumer, from, to, json, fingerprint],
      );

      return { ...plan, hash: fingerprint };
    }

    await db.query(
      `UPDATE projection_replacements SET phase = 'moving'
       WHERE operation_id = $1 AND phase = 'reviewed'`,
      [id],
    );
  };

  const commit = async (proof: Awaited<ReturnType<typeof evidence>>, boundary: Position[]) => {
    await recheck(proof, boundary);
    const changed = await db.query(
      `UPDATE quarantine_cases SET replaced_by = $1
       WHERE group_name = $2 AND case_id = ANY ($3::uuid[])
         AND reconciled_at IS NULL AND replaced_by IS NULL`,
      [id, from, proof.cases.map((c) => c.id)],
    );
    if (changed.rowCount !== proof.cases.length) throw Error("PLAN_CHANGED");

    const result = await db.query(
      `UPDATE projection_replacements SET phase = 'committed', committed_at = clock_timestamp(),
         boundary = $2, committed_hash = $3
       WHERE operation_id = $1 AND phase = 'moving' AND operator_name = current_user`,
      [id, JSON.stringify(boundary), hash],
    );
    if (result.rowCount !== 1) throw Error("STALE_REPLACEMENT");
  };

  return { evidence, prepare, commit };
}
