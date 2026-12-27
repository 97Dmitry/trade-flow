import { AppDataSource, period, type Period } from "@tradeflow/platform";
import type { ReportSummary, SummaryReader } from "../queries/organization-summary";

type SummaryRow = Omit<ReportSummary, "orgId" | "period">;

export class PgSummaryReader implements SummaryReader {
  async summary(orgId: string, filters: Period): Promise<ReportSummary> {
    const [from, to] = period(filters);
    const [row] = await AppDataSource.query<SummaryRow[]>(
      `
        WITH sales AS (
          SELECT
            d.seller_org_id,
            d.buyer_org_id,
            d.amount_minor,
            p.org_id IS NOT NULL took_part
          FROM deals d
          LEFT JOIN auction_participants p ON p.auction_id = d.auction_id
            AND p.org_id = $1
          WHERE (
              p.org_id IS NOT NULL
              OR d.seller_org_id = $1
              OR d.buyer_org_id = $1
            )
            AND (
              $2::timestamptz IS NULL
              OR d.settled_at >= $2
            )
            AND (
              $3::timestamptz IS NULL
              OR d.settled_at < $3
            )
        )
        SELECT
          jsonb_build_object(
            'count',
            count(*) FILTER (WHERE seller_org_id = $1),
            'sumMinor',
            coalesce(
              sum(amount_minor) FILTER (WHERE seller_org_id = $1),
              0
            )::text
          ) sales,
          jsonb_build_object(
            'count',
            count(*) FILTER (WHERE buyer_org_id = $1),
            'sumMinor',
            coalesce(
              sum(amount_minor) FILTER (WHERE buyer_org_id = $1),
              0
            )::text
          ) purchases,
          round(
            100.0 * count(*) FILTER (WHERE buyer_org_id = $1) / nullif(
              count(*) FILTER (WHERE took_part),
              0
            ),
            2
          )::float8 "winRatePercent",
          (
            SELECT held_minor
            FROM wallets
            WHERE org_id = $1
          ) "activeHoldsMinor"
        FROM sales
      `,
      [orgId, from, to],
    );

    return { orgId, period: { from, to }, ...row };
  }
}
