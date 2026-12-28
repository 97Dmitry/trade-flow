import assert from "node:assert/strict";
import { join } from "node:path";
import { job, ledger } from "./jobs.mjs";
import { random, save } from "./local.mjs";
import { keys, dbUrl, secret } from "./secrets.mjs";

// Сравниваем и строки, и количество. Не выгружаем поля журнала в отчёт Job.
const tables = {
  schema_migrations: "name",
  auctions: "id",
  bids: "id",
  deals: "id",
  wallets: "id",
  journal_transactions: "id",
  journal_entries: "transaction_id, line_no",
  integration_events: "event_id",
  event_deliveries: "event_id, destination",
  projection_runs: "consumer, generation",
  projection_progress: "group_name, topic, partition_no",
  projection_checks: "id",
  projection_replacements: "operation_id",
  search_withdrawals: "operation_id",
  ledger_reconciliations: "job_name, slot_start",
};
const hashes = Object.entries(tables)
  .map(
    ([table, order]) => `
      '${table}',
      (
        SELECT json_build_object(
          'rows', count(*),
          'sha256', encode(
            sha256(convert_to(
              coalesce(
                string_agg(
                  encode(sha256(convert_to(to_jsonb(t)::text, 'utf8')), 'hex'),
                  '' ORDER BY ${order}
                ),
                ''
              ),
              'utf8'
            )),
            'hex'
          )
        )
        FROM ${table} t
      )
    `,
  )
  .join(",");
const inventory = `
  SELECT
    json_build_object(
      'tables',
      json_build_object(${hashes}),
      'settlements',
      (
        SELECT count(*)
        FROM journal_transactions
        WHERE kind = 'SETTLE'
      ),
      'schema',
      (
        SELECT json_agg(name ORDER BY name)
        FROM schema_migrations
      ),
      'pending',
      (
        SELECT count(*)
        FROM event_deliveries
        WHERE status <> 'published'
      ),
      'streams',
      (
        SELECT json_agg(b ORDER BY stream, kafka_partition)
        FROM (
          SELECT
            stream,
            kafka_partition,
            max(kafka_offset)::text AS last_offset,
            count(*) AS events
          FROM integration_events
          JOIN event_deliveries USING (event_id)
          GROUP BY stream, kafka_partition
        ) b
      ),
      'projections',
      (
        SELECT json_agg(p ORDER BY consumer, generation)
        FROM (
          SELECT consumer, generation, state, start_vector, end_vector
          FROM projection_runs
        ) p
      )
    );
`;
const pg = `export PGOPTIONS="-c timezone=UTC -c datestyle=ISO"
umask 077
psql -X -qAt -v ON_ERROR_STOP=1`;
const disk = {
  volumes: [{ name: "backup", persistentVolumeClaim: { claimName: "backups" } }],
  mounts: [{ name: "backup", mountPath: "/backup" }],
};

export function postgresJob(c, role, script, storage = false, timeout = 300) {
  return job(c, role, {
    image: "postgres:18",
    credentials: "backup",
    command: ["sh", "-ec", script],
    timeout,
    ...(storage ? disk : {}),
  });
}

export async function backup(c) {
  c.guard();
  assert(c.s.release && !c.s.paused, "Сначала нужен работающий выпуск");
  const id = random(6),
    file = `/backup/${id}.dump`;
  // pg_dump использует ровно тот снимок, на котором рассчитан манифест.
  const original = await postgresJob(
    c,
    "backup",
    `
test ! -e ${file}
${pg} <<'SQL' > /tmp/metadata
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT pg_export_snapshot() AS snap \\gset
\\setenv SNAP :snap
\\! pg_dump -Fc --snapshot="$SNAP" --file=${file}.partial
\\if :SHELL_ERROR
  ROLLBACK;
  \\quit 1
\\endif
${inventory}
COMMIT;
SQL
test -s /tmp/metadata
pg_restore --list ${file}.partial > /dev/null
mv ${file}.partial ${file}
digest=$(sha256sum ${file})
printf '{"digest":"%s","metadata":' "\${digest%% *}"
cat /tmp/metadata
printf '}'`,
    true,
  );

  assert(/^[a-f0-9]{64}$/.test(original.digest) && original.metadata.schema.length);
  const record = {
    ...original,
    id,
    cluster: c.s.id,
    tag: c.s.release.tag,
    createdAt: new Date().toISOString(),
  };

  save(join(c.dir, "backup-" + id + ".json"), record);

  return record;
}

export async function restore(c, record) {
  c.guard();
  const { id, digest, metadata, cluster } = record;

  assert(/^[a-f0-9]{12}$/.test(id) && /^[a-f0-9]{64}$/.test(digest) && cluster === c.s.id);
  const db = "tf_copy_" + random(6),
    file = `/backup/${id}.dump`;
  const copy = await postgresJob(
    c,
    "restore",
    `
printf '%s  %s\\n' ${digest} ${file} | sha256sum -c - >/dev/null
createdb --template=template0 ${db}
pg_restore --exit-on-error --single-transaction -d ${db} ${file}
export PGDATABASE=${db}
${pg} <<'SQL'
${inventory}
SQL`,
    true,
  );

  assert.deepEqual(copy, metadata, "Восстановленная БД не совпадает со снимком");
  const role = "copy-" + random(5);

  secret(c, role, {
    TRADEFLOW_MODE: "demo",
    DATABASE_URL: dbUrl("tradeflow_app", keys(c).app, db),
  });

  try {
    await ledger(c, role);
  } finally {
    c.kube(["delete", "secret", "tf-" + role, "--wait=true"], { quiet: true });
  }

  // Чистим только уникальную проверенную копию, созданную этой операцией.
  await postgresJob(c, "restore", `dropdb ${db}\nprintf '{"removed":true}'`);
  c.s.verifiedBackup = { id, digest, tag: record.tag, verifiedAt: new Date().toISOString() };
  c.persist();
  console.log(
    JSON.stringify({
      backup: id,
      digest,
      restored: true,
      ledger: true,
      schema: copy.schema.at(-1),
      settlements: copy.settlements,
      streams: copy.streams,
      pending: copy.pending,
    }),
  );

  return copy;
}

export async function verifiedBackup(c) {
  const record = await backup(c);

  await restore(c, record);

  return record;
}
