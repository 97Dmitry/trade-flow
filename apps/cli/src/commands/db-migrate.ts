import { resolve } from 'node:path';

export function migrateDatabase(migrate: (directory: string) => Promise<void>) {
  return migrate(resolve(__dirname, '../../../../db/migrations'));
}
