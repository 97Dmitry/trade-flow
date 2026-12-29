import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Client } from "pg";
import { validateHistory, type Position } from "../kafka";
import { physical, type SearchSwitch } from "./search-switch";

type Plan = {
  id: string;
  from: string;
  to: string;
  cases: { id: string }[];
  boundary: Position[];
};

// Первая редакция хранится и читается в формате 0020.
export async function currentPlan(db: Client, id: string) {
  const {
    rows: [row],
  } = await db.query(
    `
      SELECT r.consumer, r.source_group, r.target_group, r.phase, r.committed_hash,
        r.operator_name = current_user AS owned,
        coalesce(p.revision, 1) AS revision, p.previous_hash,
        coalesce(p.plan, r.plan) AS plan, coalesce(p.plan_hash, r.plan_hash) AS plan_hash,
        coalesce(prior.plan, r.plan) AS previous_plan
      FROM projection_replacements r
      LEFT JOIN LATERAL (
        SELECT revision, plan, plan_hash, previous_hash
        FROM projection_revisions
        WHERE operation_id = r.operation_id
        ORDER BY revision DESC
        LIMIT 1
      ) p ON true
      LEFT JOIN projection_revisions prior
        ON prior.operation_id = r.operation_id AND prior.revision = p.revision - 1
      WHERE r.operation_id = $1
    `,
    [id],
  );

  return row;
}

// Отдельное чтение без переноса. Намерение на A всё ещё может исполниться,
// даже если в момент опроса alias ещё не изменился.
export async function checkSwitch(
  db: Client,
  port: SearchSwitch,
  id: string,
  from: string,
  to: string,
  phase: "moving" | "committed",
  boundary?: Position[],
) {
  const {
    rows: [last],
  } = await db.query(`
    SELECT operation_id, source_generation, target_generation, expected_alias, phase, boundary
    FROM search_switches
    ORDER BY ordinal DESC
    LIMIT 1
  `);
  if (
    last?.operation_id !== id ||
    last.phase !== phase ||
    last.source_generation !== from ||
    last.target_generation !== to ||
    last.expected_alias !== physical(from)
  )
    throw Error("FOREIGN_SWITCH");
  if (boundary) validateHistory(last.boundary, boundary);

  const alias = await port.read();
  if (alias === last.expected_alias) throw Error("ALIAS_NOT_CONFIRMED");
  if (alias !== physical(to)) throw Error("FOREIGN_ALIAS");

  return alias;
}

export function describeRevision(
  plan: Plan,
  previous: Plan,
  hash: string,
  previousHash: string,
  revision: number,
  alias: string | null,
) {
  const before = new Map(previous.cases.map((c) => [c.id, c]));
  const current = new Set(plan.cases.map((c) => c.id));

  return {
    ...plan,
    revision,
    hash,
    previousHash,
    alias,
    next: "apply",
    added: plan.cases.filter((c) => !before.has(c.id)).map((c) => c.id),
    changed: plan.cases
      .filter((c) => before.has(c.id) && !isDeepStrictEqual(c, before.get(c.id)))
      .map((c) => c.id),
    removed: [...before.keys()].filter((key) => !current.has(key)),
  };
}

export async function appendRevision(
  db: Client,
  plan: Plan,
  previous: Plan,
  previousHash: string,
  revision: number,
  alias: string | null,
) {
  const hash = createHash("sha256")
    .update(JSON.stringify([revision, previousHash, plan]))
    .digest("hex");

  await db.query(
    `
      INSERT INTO projection_revisions (operation_id, revision, previous_hash, plan_hash, plan)
      VALUES ($1, $2, $3, $4, $5)
    `,
    [plan.id, revision, previousHash, hash, JSON.stringify(plan)],
  );

  return describeRevision(plan, previous, hash, previousHash, revision, alias);
}
