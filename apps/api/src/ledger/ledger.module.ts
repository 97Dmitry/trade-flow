import { Module } from '@nestjs/common';
import { CoreModule } from '../core/core.module';
import { WalletService } from './services/wallet.service';
import { WalletController } from './controllers/wallet.controller';

@Module({
  imports: [CoreModule],
  providers: [WalletService],
  controllers: [WalletController],
})
export class LedgerModule {}
