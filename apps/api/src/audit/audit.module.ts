import { Module } from '@nestjs/common';
import { AuditQueries } from './services/audit.queries';
import { AuditController } from './controllers/audit.controller';
import { CoreModule } from '../core/core.module';

@Module({
  imports: [CoreModule],
  providers: [AuditQueries],
  controllers: [AuditController],
})
export class AuditModule {}
