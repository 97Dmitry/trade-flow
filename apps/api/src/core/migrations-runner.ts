import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { AppDataSource } from '../data-source';

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  const dir = resolve(__dirname, '../../../../../db/migrations');
  const password = process.env.APP_DB_PASSWORD;
  if (password !== undefined) {
    const url = new URL(process.env.DATABASE_URL);
    if (
      process.env.TRADEFLOW_MODE !== 'demo' ||
      !['postgres', '127.0.0.1'].includes(url.hostname) ||
      !/^\/(tradeflow|tradeflow_dev|tf_test_[a-f0-9]{16})$/.test(url.pathname) ||
      !/^[a-zA-Z0-9_-]{12,128}$/.test(password) ||
      process.env.TYPEORM_LOGGING === 'true'
    ) {
      throw new Error('Invalid local role configuration');
    }
  }
  const files = readdirSync(dir)
    .filter((name) => /^\d+_.+\.sql$/.test(name))
    .sort();
  if (!files.length) throw new Error('Missing SQL migrations');
  if (new Set(files.map((file) => Number(file.split('_')[0]))).size !== files.length) {
    throw new Error('Duplicate SQL migration number');
  }
  await AppDataSource.initialize();
  try {
    await AppDataSource.transaction(async (manager) => {
      await manager.query(`SELECT pg_advisory_xact_lock(hashtext('tradeflow.migrations'))`);
      await manager.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
        id serial PRIMARY KEY, timestamp bigint NOT NULL, name varchar(255) NOT NULL UNIQUE
      )`);
      const applied = await manager.query<{ name: string }[]>('SELECT name FROM schema_migrations');
      for (const file of files) {
        if (applied.some((row) => row.name === file)) continue;
        console.log('Применение миграции:', file);
        await manager.query(readFileSync(join(dir, file), 'utf8'));
        await manager.query('INSERT INTO schema_migrations(timestamp, name) VALUES ($1,$2)', [
          Date.now(),
          file,
        ]);
      }
      if (password !== undefined) {
        await manager.query(`SELECT set_config('tradeflow.bootstrap_password',$1,true)`, [
          password,
        ]);
        await manager.query(readFileSync(join(dir, '../bootstrap/application-role.sql'), 'utf8'));
      }
    });
  } finally {
    await AppDataSource.destroy();
  }
}

main().catch((error) => {
  console.error('Migration failed:', error.message);
  process.exitCode = 1;
});
