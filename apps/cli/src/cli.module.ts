import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { AuctionApiModule } from "@tradeflow/auction/nest";
import { auctionEntities } from "@tradeflow/auction/persistence";
import { AuditModule } from "@tradeflow/audit/nest";
import { identityEntities } from "@tradeflow/identity/persistence";
import { LedgerModule } from "@tradeflow/ledger/nest";
import { ledgerEntities } from "@tradeflow/ledger/persistence";
import { notificationEntities } from "@tradeflow/notifications/persistence";
import { organizationEntities } from "@tradeflow/organization/persistence";
import { PlatformModule } from "@tradeflow/platform/nest";
import { configureDatabase, OutboxEntity } from "@tradeflow/platform/persistence";
import { catalog } from "./commands/demo-catalog";
import { round } from "./commands/demo-round";
import { seed } from "./commands/demo-seed";

@Module({ imports: [PlatformModule, LedgerModule, AuditModule, AuctionApiModule.register()] })
export class CliModule {}

export async function runDemo(command: string) {
  configureDatabase([
    OutboxEntity,
    ...identityEntities,
    ...organizationEntities,
    ...ledgerEntities,
    ...auctionEntities,
    ...notificationEntities,
  ]);
  const app = await NestFactory.createApplicationContext(CliModule, {
    logger: false,
    abortOnError: false,
  });

  try {
    switch (command) {
      case "demo:seed":
        return await seed(app);
      case "demo:round":
        return await round(app);
      case "demo:catalog":
        return await catalog(app);
      default:
        throw new Error("Unknown command");
    }
  } finally {
    await app.close();
  }
}
