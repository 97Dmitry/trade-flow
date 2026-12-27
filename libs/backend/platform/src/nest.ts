import { Module } from "@nestjs/common";
import { UnitOfWork } from "./database/unit-of-work";
import { TimeService } from "./database/db-clock";
import { DatabaseService } from "./database/database.service";
import { OutboxService } from "./outbox/pg-outbox";

import { PgIdempotencyStore } from "./idempotency/pg-idempotency-store";

const providers = [DatabaseService, UnitOfWork, TimeService, OutboxService, PgIdempotencyStore];

@Module({ providers, exports: providers })
export class PlatformModule {}
