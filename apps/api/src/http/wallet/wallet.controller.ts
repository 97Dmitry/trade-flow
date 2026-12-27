import { Controller, Get, Req, Query, Header, NotFoundException } from "@nestjs/common";
import type { AuthRequest } from "../access/auth-request";
import { WalletQueries } from "@tradeflow/ledger";
import { csv } from "../common/csv";
import { PageDTO } from "../common/page.dto";
import { EntriesDTO } from "./dto/entries.dto";
import type { GetWalletRDO } from "./rdo/get-wallet.rdo";
import type { GetHoldsRDO } from "./rdo/get-holds.rdo";
import type { GetEntriesRDO } from "./rdo/get-entries.rdo";

@Controller("wallet")
export class WalletController {
  constructor(private readonly wallet: WalletQueries) {}

  @Get() async balance(@Req() req: AuthRequest): Promise<GetWalletRDO> {
    const result = await this.wallet.balance(req.organization!.id);
    if (!result) throw new NotFoundException();

    return result;
  }

  @Get("holds") async holds(@Req() req: AuthRequest, @Query() q: PageDTO): Promise<GetHoldsRDO> {
    const { items, nextCursor } = await this.wallet.holds(req.organization!.id, q);

    return {
      items: items.map(({ id, auctionId, amountMinor, createdAt }) => ({
        id,
        auctionId,
        amountMinor,
        createdAt: createdAt.toISOString(),
      })),
      nextCursor,
    };
  }

  @Get("entries") async entries(
    @Req() req: AuthRequest,
    @Query() q: EntriesDTO,
  ): Promise<GetEntriesRDO> {
    const { items, nextCursor } = await this.wallet.entries(req.organization!.id, q);

    return {
      items: items.map(
        ({ id, transactionId, auctionId, kind, account, signedAmountMinor, createdAt }) => ({
          id,
          transactionId,
          auctionId,
          kind,
          account,
          signedAmountMinor,
          createdAt: createdAt.toISOString(),
        }),
      ),
      nextCursor,
    };
  }

  @Get("entries.csv")
  @Header("Content-Type", "text/csv; charset=utf-8")
  @Header("Content-Disposition", 'attachment; filename="entries.csv"')
  async export(@Req() req: AuthRequest, @Query() q: EntriesDTO) {
    const { items } = await this.wallet.entries(req.organization!.id, q, true);

    return csv([
      ["id", "transactionId", "auctionId", "kind", "account", "signedAmountMinor", "createdAt"],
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
