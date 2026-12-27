import { Module } from "@nestjs/common";
import { AuditService } from "@tradeflow/audit";
import { AuditModule } from "@tradeflow/audit/nest";
import { LedgerWriter } from "@tradeflow/ledger";
import { LedgerModule } from "@tradeflow/ledger/nest";
import { OutboxService, PgIdempotencyStore, UnitOfWork } from "@tradeflow/platform";
import { PlatformModule } from "@tradeflow/platform/nest";
import { OrganizationCommands } from "../infrastructure/organization-commands";
import { OrganizationQueries } from "../infrastructure/organization-queries";

@Module({
  imports: [PlatformModule, LedgerModule, AuditModule],
  providers: [
    OrganizationQueries,
    {
      provide: OrganizationCommands,
      inject: [UnitOfWork, PgIdempotencyStore, LedgerWriter, AuditService, OutboxService],
      useFactory: (...deps: ConstructorParameters<typeof OrganizationCommands>) =>
        new OrganizationCommands(...deps),
    },
  ],
  exports: [OrganizationCommands, OrganizationQueries],
})
export class OrganizationModule {}
