import "./bootstrap/database";
import { Module } from "@nestjs/common";
import { apiContexts } from "./bootstrap/register-contexts";
import { RateLimiter } from "./http/access/rate-limit.guard";
import { RequestGuard } from "./http/access/request.guard";
import { HealthService } from "./http/health/health.service";
import { HealthController } from "./http/health/health.controller";
import { MetricsController } from "./http/metrics/metrics.controller";
import { AuthController } from "./http/auth/auth.controller";
import { OrganizationController } from "./http/organizations/organization.controller";
import { InvitationController } from "./http/organizations/invitation.controller";
import { AuctionController, CategoryController } from "./http/auctions/auction.controller";
import { BidsController } from "./http/auctions/bids.controller";
import { WalletController } from "./http/wallet/wallet.controller";
import { AuditController } from "./http/audit/audit.controller";
import { NotificationController } from "./http/notifications/notification.controller";
import { WorkspaceController } from "./http/workspace/workspace.controller";
import { ReportsController } from "./http/reports/reports.controller";
import { AnalyticsController } from "./http/analytics/analytics.controller";
import { AnalyticsClient } from "./http/analytics/analytics.client";
import { CatalogEngine } from "./http/search/catalog-engine";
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
