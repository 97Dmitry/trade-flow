import { AppDataSource, UnitOfWork } from "@tradeflow/platform";
import { DataSource, type EntityManager } from "typeorm";
import { reconcileSnapshot } from "./reconcile";

type Outcome = "ok" | "mismatch" | "error";
type Run = { state: "busy" | "completed" } | { state: Outcome; seconds: number };
type Status = {
  completed: boolean;
  last: Date | null;
  clean: Date | null;
  discrepancies: Record<string, number> | null;
};

async function status() {
  const [row] = await AppDataSource.query<Status[]>(`
    SELECT
      EXISTS (
        SELECT FROM ledger_reconciliations
        WHERE job_name = 'ledger'
          AND slot_start = date_trunc('minute', statement_timestamp(), 'UTC')
      ) AS completed,
      (
        SELECT finished_at
        FROM ledger_reconciliations
        WHERE outcome = 'ok'
        ORDER BY slot_start DESC
        LIMIT 1
      ) AS clean,
      r.finished_at AS last,
      r.discrepancies
    FROM (
      VALUES (1)
    ) anchor (n)
    LEFT JOIN (
      SELECT finished_at, discrepancies
      FROM ledger_reconciliations
      WHERE outcome <> 'error'
      ORDER BY slot_start DESC
      LIMIT 1
    ) r ON true
  `);

  return row;
}

async function run(manager: EntityManager): Promise<Run> {
  // Ключ зарезервирован для ledger. При смене минуты время фиксируем уже под блокировкой.
  const [{ locked }] = await manager.query<{ locked: boolean }[]>(
    "SELECT pg_try_advisory_lock(1413894999, 1) AS locked",
  );
  if (!locked) return { state: "busy" };

  const [start] = await manager.query<{ at: string }[]>(`
    SELECT statement_timestamp()::text AS at
    WHERE NOT EXISTS (
        SELECT FROM ledger_reconciliations
        WHERE job_name = 'ledger'
          AND slot_start = date_trunc('minute', statement_timestamp(), 'UTC')
      )
  `);
  if (!start) return { state: "completed" };

  let outcome: Outcome;
  let discrepancies: Record<string, number> | null = null;

  try {
    const snapshot = await new UnitOfWork().snapshot(reconcileSnapshot, manager);

    outcome = snapshot.ok ? "ok" : "mismatch";
    discrepancies = snapshot.discrepancies;
  } catch {
    outcome = "error";
  }

  // Только исходная сессия может записать результат. Результат фиксируется после READ ONLY.
  const [{ seconds }] = await manager.query<{ seconds: number }[]>(
    `
      INSERT INTO ledger_reconciliations (
        job_name,
        slot_start,
        started_at,
        finished_at,
        outcome,
        version,
        discrepancies
      )
      VALUES (
        'ledger',
        date_trunc('minute', $1::timestamptz, 'UTC'),
        $1,
        clock_timestamp(),
        $2,
        1,
        $3
      )
      RETURNING
        extract(epoch FROM finished_at - started_at)::float8 AS seconds
    `,
    [start.at, outcome, discrepancies],
  );

  await manager.query(`
    DELETE FROM ledger_reconciliations
    WHERE job_name = 'ledger'
      AND slot_start < statement_timestamp() - interval '30 days'
      AND slot_start NOT IN (
        (
          SELECT slot_start
          FROM ledger_reconciliations
          WHERE outcome = 'ok'
          ORDER BY slot_start DESC
          LIMIT 1
        )
        UNION
        (
          SELECT slot_start
          FROM ledger_reconciliations
          WHERE outcome <> 'error'
          ORDER BY slot_start DESC
          LIMIT 1
        )
      )
  `);

  return { state: outcome, seconds };
}

export async function reconcileScheduled(): Promise<Run & Status> {
  const latest = await status();
  if (latest.completed) return { ...latest, state: "completed" };

  // Выделенная сессия не возвращается в пул денежных команд, даже при сбое unlock.
  const source = new DataSource({
    type: "postgres",
    url: process.env.DATABASE_URL,
    poolSize: 1,
    connectTimeoutMS: 3000,
    synchronize: false,
    logging: false,
  });

  await source.initialize();
  let result: Run;

  try {
    const runner = source.createQueryRunner();

    try {
      await runner.connect();
      result = await run(runner.manager);
    } finally {
      await runner.release();
    }
  } finally {
    await source.destroy();
  }

  return { ...(await status()), ...result };
}
