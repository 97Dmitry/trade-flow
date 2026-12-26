import { Module } from '@nestjs/common';
import { PostingModule } from '../ledger/posting.module';
import { CoreModule } from '../core/core.module';
import { OutboxModule } from '../outbox/outbox.module';
import { AuditWriteModule } from '../audit/audit-write.module';
import { Trading } from './services/trading';

// Общие операции ставки и расчёта. Ни один модуль здесь не регистрирует HTTP-маршруты.
@Module({
  imports: [CoreModule, PostingModule, AuditWriteModule, OutboxModule],
  providers: [Trading],
  exports: [Trading, CoreModule, PostingModule, AuditWriteModule],
})
export class TradingModule {}
