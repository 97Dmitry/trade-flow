import { page } from "@tradeflow/platform";
import type {
  ParticipationFilters,
  WorkspaceLot,
  WorkspaceReader,
  WorkspaceResult,
} from "../queries/workspace-lots";

type LotRow = Omit<WorkspaceLot, "endsAt"> & { endsAt: Date | null };

export class PgWorkspaceReader implements WorkspaceReader {
  async lots(
    orgId: string,
    buying: boolean,
    includeDrafts: boolean,
    filters: ParticipationFilters,
  ): Promise<WorkspaceResult> {
    const { items, nextCursor } = await page<LotRow>(
      "lots",
      `
        SELECT *
        FROM (
          SELECT
            a.id,
            a.title,
            coalesce(b.amount_minor, a.start_minor) "amountMinor",
            a.ends_at "endsAt",
            a.created_at sort_at,
            CASE
              WHEN a.status <> 'PUBLISHED' THEN a.status
              WHEN a.starts_at > statement_timestamp() THEN 'SCHEDULED'
              WHEN a.ends_at > statement_timestamp() THEN 'LIVE'
              ELSE 'SETTLING'
            END phase,
            CASE
              WHEN p.org_id IS NULL THEN NULL
              WHEN a.status = 'SOLD' THEN CASE
                WHEN b.bidder_org_id = $1 THEN 'WON'
                ELSE 'LOST'
              END
              WHEN b.bidder_org_id = $1 THEN 'LEADING'
              ELSE 'OUTBID'
            END participation
          FROM auctions a
          LEFT JOIN bids b ON b.id = a.leading_bid_id
          LEFT JOIN auction_participants p ON p.auction_id = a.id
            AND p.org_id = $1
          WHERE CASE
              WHEN $2::boolean THEN p.org_id IS NOT NULL
              ELSE a.seller_org_id = $1
              AND (
                a.published_at IS NOT NULL
                OR $3::boolean
              )
            END
        ) lots
        WHERE (
            $4::text IS NULL
            OR phase = $4
          )
          AND (
            $5::text IS NULL
            OR participation = $5
          )
      `,
      [orgId, buying, includeDrafts, filters.phase ?? null, filters.participation ?? null],
      filters,
    );

    return {
      items: items.map((lot) => ({ ...lot, endsAt: lot.endsAt?.toISOString() ?? null })),
      nextCursor,
    };
  }
}
