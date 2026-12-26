import { Module } from '@nestjs/common';
import { DatabaseService } from './database.service';
import { UnitOfWork } from './services/unit-of-work';
import { TimeService } from './services/time.service';
import { IdempotencyService } from './services/idempotency.service';

@Module({
  providers: [UnitOfWork, DatabaseService, TimeService, IdempotencyService],
  exports: [UnitOfWork, DatabaseService, TimeService, IdempotencyService],
})
export class CoreModule {}
