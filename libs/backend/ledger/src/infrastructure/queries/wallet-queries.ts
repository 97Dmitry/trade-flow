import { AppDataSource, page, period, type Page, type Period } from "@tradeflow/platform";
import type { GetWalletRDO, GetHoldsRDO, GetEntriesRDO } from "../../application/read-models";

type EntryFilters = Page & Period & { kind?: string; auctionId?: string };

export class WalletQueries {
  async balance(org: string) {
    const [result] = await AppDataSource.query<GetWalletRDO[]>(
      `
        SELECT
          currency,
          version,
          available_minor "availableMinor",
          held_minor "heldMinor",
          (available_minor + held_minor) "totalMinor"
        FROM wallets
        WHERE org_id = $1
      `,
      [org],
    );

    return result ?? null;
  }

  holds(org: string, q: Page): Promise<GetHoldsRDO> {
    return page<GetHoldsRDO["items"][number]>(
      "holds",
      `
        SELECT
          h.id,
          h.auction_id "auctionId",
          h.amount_minor "amountMinor",
          h.created_at "createdAt",
          h.created_at sort_at
        FROM holds h
        JOIN wallets w ON w.id = h.wallet_id
        WHERE w.org_id = $1
          AND h.status = 'ACTIVE'
      `,
      [org],
      q,
    );
  }

  entries(org: string, q: EntryFilters, exporting = false): Promise<GetEntriesRDO> {
    return page<GetEntriesRDO["items"][number]>(
      "entries",
      `
        SELECT
          e.id,
          t.id "transactionId",
          t.auction_id "auctionId",
          t.kind,
          a.type account,
          e.signed_amount_minor "signedAmountMinor",
          t.created_at "createdAt",
          t.created_at sort_at
        FROM ledger_accounts a
        JOIN journal_entries e ON e.account_id = a.id
        JOIN journal_transactions t ON t.id = e.transaction_id
        WHERE a.owner_id = $1
          AND (
            $2::timestamptz IS NULL
            OR t.created_at >= $2
          )
          AND (
            $3::timestamptz IS NULL
            OR t.created_at < $3
          )
          AND (
            $4::text IS NULL
            OR t.kind = $4
          )
          AND (
            $5::uuid IS NULL
            OR t.auction_id = $5
          )
      `,
      [org, ...period(q), q.kind ?? null, q.auctionId ?? null],
      q,
      exporting,
    );
  }
}
