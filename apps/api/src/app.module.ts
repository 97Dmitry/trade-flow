import "./bootstrap/database";
import { Module } from "@nestjs/common";
import { apiContexts } from "./bootstrap/register-contexts";
import { RateLimiter, RequestGuard } from "./http/access";
import {
  HealthService,
  HealthController,
  MetricsController,
  AuthController,
  OrganizationController,
  InvitationController,
  AuctionController,
  CategoryController,
  BidsController,
  WalletController,
  AuditController,
  NotificationController,
  WorkspaceController,
  ReportsController,
  AnalyticsController,
  AnalyticsClient,
  CatalogEngine,
} from "./http";
import { RealtimeModule } from "./realtime";

@Module({
  imports: [...apiContexts, RealtimeModule],
  controllers: [
    HealthController,
    MetricsController,
    AuthController,
    OrganizationController,
    InvitationController,
    CategoryController,
    AuctionController,
    BidsController,
    WalletController,
    AuditController,
    NotificationController,
    WorkspaceController,
    ReportsController,
    AnalyticsController,
  ],
  providers: [HealthService, RateLimiter, RequestGuard, AnalyticsClient, CatalogEngine],
})
export class AppModule {}
