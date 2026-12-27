import { Module } from "@nestjs/common";
import { LedgerWriter } from "./infrastructure/ledger-writer";
import { WalletQueries } from "./infrastructure/queries/wallet-queries";

@Module({
  providers: [LedgerWriter, WalletQueries],
  exports: [LedgerWriter, WalletQueries],
})
export class LedgerModule {}
