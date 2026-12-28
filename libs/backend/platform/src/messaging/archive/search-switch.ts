import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { validateHistory, type Position } from "../kafka";

export interface SearchSwitch {
  id?: string;
  withdraw?: boolean;
  from?: string | null;
  read(): Promise<string | null>;
  move(previous: string | null): Promise<void>;
}

type Intent = {
  operation_id: string;
  source_generation: string | null;
  target_generation: string;
  expected_alias: string | null;
  phase: "moving" | "repairing" | "committed";
  boundary: Position[];
};

export function physical(generation: string | null) {
  if (generation === null) return null;
  if (!/^g(?:\d{4}|[1-9]\d{4,5})$/.test(generation)) throw Error("INVALID_GENERATION");

  return "tradeflow-auctions-v001-" + generation.slice(1).padStart(6, "0");
}

// До записи намерения в PostgreSQL UUID существует только в файле стенда.
// Проверяем владельца файла в обёртке, состояние и alias — под общей блокировкой.
export async function withdrawSearch(
  db: Client,
  port: SearchSwitch,
  active: string | null,
  target: string,
) {
  if (!port.id || port.from !== active || target === active) throw Error("FOREIGN_SWITCH");

  const result = await db.query(
    `SELECT 1 FROM search_switches WHERE operation_id = $1 OR phase <> 'committed'
     UNION ALL SELECT 1 FROM projection_replacements WHERE operation_id = $1`,
    [port.id],
  );
  if (result.rowCount || (await port.read()) !== physical(active)) throw Error("EFFECT_POSSIBLE");
  await db.query(
    `INSERT INTO search_withdrawals (operation_id, source_generation, target_generation)
     VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
    [port.id, active, target],
  );
  const owned = await db.query(
    `SELECT 1 FROM search_withdrawals
     WHERE operation_id = $1 AND source_generation IS NOT DISTINCT FROM $2
       AND target_generation = $3 AND operator_name = current_user`,
    [port.id, active, target],
  );
  if (!owned.rowCount) throw Error("FOREIGN_SWITCH");

  return { id: port.id, phase: "abandoned" };
}

// Вызывается под сессионной блокировкой после повторной сверки кандидата.
// Незавершённую операцию продолжаем вперёд: тайм-аут не доказывает откат.
export async function moveSearch(
  db: Client,
  port: SearchSwitch,
  active: string | null,
  generation: string,
  boundary: Position[],
) {
  const {
    rows: [last],
  } = await db.query<Intent>(`
    SELECT operation_id, source_generation, target_generation, expected_alias, phase, boundary
    FROM search_switches
    ORDER BY ordinal DESC
    LIMIT 1
  `);
  const target = physical(generation);
  const found = await port.read();
  // В kind нет локального переключателя, повтор стартового Job узнаёт
  // единственное незавершённое намерение для фиксированного g0001.
  const pending = last && last.phase !== "committed";
  const id = port.id ?? (pending ? last.operation_id : randomUUID());
  const retry = last?.operation_id === id;
  if (pending && !retry) throw Error("SWITCH_BUSY");

  const source = retry ? last.source_generation : active;
  const expected = physical(source);
  if (port.from !== undefined && port.from !== source) throw Error("GENERATION_MOVED");

  if (retry) {
    if (
      last.target_generation !== generation ||
      last.expected_alias !== expected ||
      active !== (last.phase === "moving" ? source : generation)
    )
      throw Error("SWITCH_MOVED");
    validateHistory(last.boundary, boundary);
    if (found !== expected && found !== target) throw Error("FOREIGN_ALIAS");
    if (last.phase === "committed" && found === target) return;
    await db.query(
      `
      UPDATE search_switches
      SET phase = CASE WHEN phase = 'committed' THEN 'repairing' ELSE phase END,
          boundary = $2,
          updated_at = clock_timestamp()
      WHERE operation_id = $1
    `,
      [id, JSON.stringify(boundary)],
    );
  } else {
    if (found !== expected) throw Error("FOREIGN_ALIAS");
    if (
      port.id &&
      (await db.query("SELECT 1 FROM search_switches WHERE operation_id = $1", [id])).rowCount
    )
      throw Error("STALE_SWITCH");
    if (active === generation) return;
    await db.query(
      `
      INSERT INTO search_switches (
        ordinal, operation_id, source_generation, target_generation, expected_alias, boundary, phase
      )
      SELECT coalesce(max(ordinal), 0) + 1, $1, $2, $3, $4, $5, 'moving'
      FROM search_switches
    `,
      [id, source, generation, expected, JSON.stringify(boundary)],
    );
  }

  if (found !== target) await port.move(source);
  if ((await port.read()) !== target) throw Error("ALIAS_NOT_CONFIRMED");

  return id;
}

export async function commitSearch(db: Client, id: string) {
  const result = await db.query(
    `
    UPDATE search_switches
    SET phase = 'committed', updated_at = clock_timestamp()
    WHERE operation_id = $1 AND phase <> 'committed'
  `,
    [id],
  );
  if (result.rowCount !== 1) throw Error("STALE_SWITCH");
}
