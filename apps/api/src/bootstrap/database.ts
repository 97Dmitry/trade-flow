import { configureDatabase, OutboxEntity } from '@tradeflow/platform/persistence';
import { identityEntities } from '@tradeflow/identity/persistence';
import { organizationEntities } from '@tradeflow/organization/persistence';
import { ledgerEntities } from '@tradeflow/ledger/persistence';
import { auctionEntities } from '@tradeflow/auction/persistence';
import { notificationEntities } from '@tradeflow/notifications/persistence';

export const AppDataSource = configureDatabase([
  ...identityEntities,
  ...organizationEntities,
  ...ledgerEntities,
  ...auctionEntities,
  ...notificationEntities,
  OutboxEntity,
]);
