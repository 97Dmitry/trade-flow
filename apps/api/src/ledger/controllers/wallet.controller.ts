import { Controller, Get, Req, Query, Header } from '@nestjs/common';
import type { AuthRequest } from '../../auth';
import { EntriesDTO, PageDTO, csv } from '../../common/page';
import { WalletService } from '../services/wallet.service';

@Controller('wallet')
export class WalletController {
  constructor(private wallet: WalletService) {}
  @Get() balance(@Req() req: AuthRequest) {
    return this.wallet.balance(req.organization!.id);
  }
  @Get('holds') holds(@Req() req: AuthRequest, @Query() q: PageDTO) {
    return this.wallet.holds(req.organization!.id, q);
  }
  @Get('entries') entries(@Req() req: AuthRequest, @Query() q: EntriesDTO) {
    return this.wallet.entries(req.organization!.id, q);
  }
  @Get('entries.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="entries.csv"')
  async export(@Req() req: AuthRequest, @Query() q: EntriesDTO) {
    const { items } = await this.wallet.entries(req.organization!.id, q, true);
    return csv([
      ['id', 'transactionId', 'auctionId', 'kind', 'account', 'signedAmountMinor', 'createdAt'],
      ...items.map((x) => [
        x.id,
        x.transactionId,
        x.auctionId,
        x.kind,
        x.account,
        x.signedAmountMinor,
        x.createdAt,
      ]),
    ]);
  }
}
