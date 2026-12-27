import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AppDataSource } from "./data-source";

export async function migrate(dir: string) {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");

  const password = process.env.APP_DB_PASSWORD;
  const roles = ["relay", "operator", "search", "analytics", "notifications"];
  const credentials = roles.map((name) => process.env[`${name.toUpperCase()}_DB_PASSWORD`]);
  const extended = credentials.some((p) => p !== undefined);

  if (password !== undefined || extended) {
    const url = new URL(process.env.DATABASE_URL);

    if (
      process.env.TRADEFLOW_MODE !== "demo" ||
      !["postgres", "127.0.0.1"].includes(url.hostname) ||
      !/^\/(tradeflow|tradeflow_dev|tf_test_[a-f0-9]{16})$/.test(url.pathname) ||
      (password !== undefined && !/^[a-zA-Z0-9_-]{12,128}$/.test(password)) ||
      (extended &&
        (credentials.some((p) => !p || !/^[a-zA-Z0-9_-]{20,128}$/.test(p)) ||
          new Set(credentials).size !== roles.length)) ||
      process.env.TYPEORM_LOGGING === "true"
    ) {
      throw new Error("Invalid local role configuration");
    }
  }

  const files = readdirSync(dir)
    .filter((name) => /^\d+_.+\.sql$/.test(name))
    .sort();
  if (!files.length) throw new Error("Missing SQL migrations");

  if (new Set(files.map((file) => Number(file.split("_")[0]))).size !== files.length) {
    throw new Error("Duplicate SQL migration number");
  }

  await AppDataSource.initialize();

  try {
    await AppDataSource.transaction(async (manager) => {
      await manager.query(`SELECT pg_advisory_xact_lock(hashtext('tradeflow.migrations'))`);
      await manager.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          id serial PRIMARY KEY,
          timestamp bigint NOT NULL,
          name varchar(255) NOT NULL UNIQUE
        )
      `);
      const applied = await manager.query<{ name: string }[]>("SELECT name FROM schema_migrations");

      for (const file of files) {
        if (applied.some((row) => row.name === file)) continue;
        console.log("Применение миграции:", file);
        await manager.query(readFileSync(join(dir, file), "utf8"));
        await manager.query("INSERT INTO schema_migrations (timestamp, name) VALUES ($1, $2)", [
          Date.now(),
          file,
        ]);
      }

      if (password !== undefined) {
        await manager.query(`SELECT set_config('tradeflow.bootstrap_password', $1, true)`, [
          password,
        ]);
        await manager.query(readFileSync(join(dir, "../bootstrap/application-role.sql"), "utf8"));
      }

      if (extended) {
        for (const [index, role] of roles.entries())
          await manager.query("SELECT set_config($1, $2, true)", [
            "tradeflow.tf_" + role,
            credentials[index],
          ]);
        await manager.query(readFileSync(join(dir, "../bootstrap/event-roles.sql"), "utf8"));
        await manager.query(
          readFileSync(
            join(dir, "../../apps/notifications-delivery/migrations/0001_delivery_inbox.sql"),
            "utf8",
          ),
        );
      }
    });
  } finally {
    await AppDataSource.destroy();
  }
}
