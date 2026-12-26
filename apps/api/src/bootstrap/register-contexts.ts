import { PlatformModule } from '@tradeflow/platform/nest';
import { AuctionApiModule } from '@tradeflow/auction/nest';
import { IdentityModule } from '@tradeflow/identity/nest';
import { OrganizationModule } from '@tradeflow/organization/nest';
import { lockActiveMember } from '@tradeflow/organization';
import { LedgerModule } from '@tradeflow/ledger/nest';
import { AuditModule } from '@tradeflow/audit/nest';
import { NotificationsModule } from '@tradeflow/notifications/nest';
import { ReportingModule } from '@tradeflow/reporting/nest';
import { auctionRefusal } from '../http/auctions/auction-receipt';

export const auctionContext = AuctionApiModule.register(auctionRefusal);

export const apiContexts = [
  PlatformModule,
  IdentityModule,
  OrganizationModule,
  auctionContext,
  LedgerModule,
  AuditModule,
  NotificationsModule.register(lockActiveMember),
  ReportingModule,
];
