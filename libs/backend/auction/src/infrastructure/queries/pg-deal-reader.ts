import { AppDataSource } from "@tradeflow/platform";
import type { Deal, DealReader } from "../../application/queries/get-deal";

type DealRow = Omit<Deal, "settledAt"> & { settledAt: Date };

export class PgDealReader implements DealReader {
  async deal(orgId: string, auctionId: string, showTransaction: boolean): Promise<Deal | null> {
    const [deal] = await AppDataSource.query<DealRow[]>(
      `
        SELECT
          d.auction_id "auctionId",
          o.name counterparty,
          d.amount_minor "amountMinor",
          d.settled_at "settledAt",
          CASE
            WHEN $3::boolean THEN d.journal_transaction_id
          END "transactionId"
        FROM deals d
        JOIN organizations o ON o.id = CASE
          WHEN d.seller_org_id = $1 THEN d.buyer_org_id
          ELSE d.seller_org_id
        END
        WHERE d.auction_id = $2
          AND $1 IN (d.seller_org_id, d.buyer_org_id)
      `,
      [orgId, auctionId, showTransaction],
    );

    return deal ? { ...deal, settledAt: deal.settledAt.toISOString() } : null;
  }
}
