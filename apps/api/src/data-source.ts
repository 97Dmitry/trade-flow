import { DataSource } from 'typeorm';
import * as path from 'path';

export const AppDataSource = new DataSource({
  type: 'postgres',
  url: process.env.DATABASE_URL,
  synchronize: false,
  logging: false,
  entities: [
    path.resolve(__dirname, './user/entities/*.entity.js'),
    path.resolve(__dirname, './auth/entities/*.entity.js'),
    path.resolve(__dirname, './organization/entities/*.entity.js'),
    path.resolve(__dirname, './ledger/entities/*.entity.js'),
    path.resolve(__dirname, './auction/entities/*.entity.js'),
    path.resolve(__dirname, './outbox/entities/*.entity.js'),
    path.resolve(__dirname, './notifications/entities/*.entity.js'),
  ],
  connectTimeoutMS: 3000,
  subscribers: [],
});
