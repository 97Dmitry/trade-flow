import { DataSource, type EntitySchema } from "typeorm";

// Список метаданных предоставляет конкретный процесс до открытия пула.
export const AppDataSource = new DataSource({
  type: "postgres",
  url: process.env.DATABASE_URL,
  synchronize: false,
  logging: false,
  connectTimeoutMS: 3000,
});

export function configureDatabase(entities: readonly (Function | EntitySchema)[]) {
  if (AppDataSource.isInitialized) throw Error("Database already initialized");
  if (new Set(entities).size !== entities.length) throw Error("Duplicate entity registration");

  return AppDataSource.setOptions({ entities: [...entities] });
}
