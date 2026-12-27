import { Module } from "@nestjs/common";
import { UnitOfWork, TimeService, DatabaseService } from "./database";
import { OutboxService } from "./outbox";
import { PgIdempotencyStore } from "./idempotency";

const providers = [DatabaseService, UnitOfWork, TimeService, OutboxService, PgIdempotencyStore];

@Module({ providers, exports: providers })
export class PlatformModule {}
