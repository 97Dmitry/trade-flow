import { Module } from '@nestjs/common';
import { HealthController } from './health';
import { HealthService } from './health';
import { CoreModule } from './core/core.module';
import { OutboxModule } from './outbox/outbox.module';
import { NotificationsModule } from './notifications/notifications.module';
import { ReportsModule } from './reports/reports.module';
import { AuditModule } from './audit/audit.module';
import { UserModule } from './user/user.module';
import { AuthModule } from './auth/auth.module';
import { OrganizationModule } from './organization/organization.module';
import { LedgerModule } from './ledger/ledger.module';
import { AuctionModule } from './auction/auction.module';
import { WorkspaceModule } from './workspace/workspace.module';
import { RealtimeModule } from './realtime/realtime.module';
import { MetricsModule } from './metrics/metrics.module';
import { RequestGuard } from './request.guard';

@Module({
  imports: [
    CoreModule,
    OutboxModule,
    NotificationsModule,
    ReportsModule,
    AuditModule,
    UserModule,
    AuthModule,
    OrganizationModule,
    LedgerModule,
    AuctionModule,
    WorkspaceModule,
    RealtimeModule,
    MetricsModule,
  ],
  controllers: [HealthController],
  providers: [HealthService, RequestGuard],
})
export class AppModule {}
