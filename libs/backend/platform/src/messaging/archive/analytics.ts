import type { Client } from "pg";
import { verifyGeneration } from "./generation";
import type { BrokerAccess } from "../kafka/client";

// The reference is deliberately independent of the event log and read models.
// Amounts are text all the way to the offline verifier, including SQL sums.
async function reference(db: Client) {
  const bids = await db.query(`
    SELECT
      id,
      auction_id AS "auctionId",
      bidder_org_id AS "bidderOrgId",
      amount_minor::text AS "amountMinor"
    FROM bids
    ORDER BY id
  `);
  const deals = await db.query(`
    SELECT
      id,
      auction_id AS "auctionId",
      winning_bid_id AS "winningBidId",
      seller_org_id AS "sellerOrgId",
      buyer_org_id AS "buyerOrgId",
      amount_minor::text AS "amountMinor"
    FROM deals
    ORDER BY id
  `);
  const lots = await db.query(
    `
      SELECT id, version::text, status
      FROM auctions
      WHERE published_at IS NOT NULL
      ORDER BY id
    `,
  );
  const reports = await db.query(`
    WITH sales AS (
      SELECT seller_org_id org_id, count(*) n, sum(amount_minor) amount
      FROM deals
      GROUP BY seller_org_id
    ),
    purchases AS (
      SELECT buyer_org_id org_id, count(*) n, sum(amount_minor) amount
      FROM deals
      GROUP BY buyer_org_id
    ),
    participations AS (
      SELECT p.org_id, count(DISTINCT p.auction_id) n
      FROM auction_participants p
      JOIN deals d ON d.auction_id = p.auction_id
      GROUP BY p.org_id
    )
    SELECT
      o.id,
      jsonb_build_object(
        'purchases',
        jsonb_build_object(
          'count',
          coalesce(b.n, 0),
          'sumMinor',
          coalesce(b.amount, 0)::text
        ),
        'sales',
        jsonb_build_object(
          'count',
          coalesce(s.n, 0),
          'sumMinor',
          coalesce(s.amount, 0)::text
        ),
        'wonLots',
        coalesce(b.n, 0),
        'participatedSoldLots',
        coalesce(p.n, 0),
        'winRatePercent',
        round(100.0 * coalesce(b.n, 0) / nullif(p.n, 0), 2)
      ) AS summary
    FROM organizations o
    LEFT JOIN purchases b ON o.id = b.org_id
    LEFT JOIN sales s ON o.id = s.org_id
    LEFT JOIN participations p ON o.id = p.org_id
    ORDER BY o.id
  `);

  return { bids: bids.rows, deals: deals.rows, lots: lots.rows, reports: reports.rows };
}

export async function verifyAnalytics(
  url: string,
  auth: BrokerAccess,
  generation: string,
  check: (expected: Awaited<ReturnType<typeof reference>>) => Promise<Record<string, number>>,
  activate = false,
) {
  if (!/^g[0-9]{1,16}$/.test(generation)) throw Error("BAD_GENERATION");

  return verifyGeneration(
    url,
    auth,
    "analytics",
    generation,
    reference,
    async (expected) => {
      const counts = Object.fromEntries(Object.entries(expected).map(([k, v]) => [k, v.length]));
      const result = await check(expected);
      if (!result || Object.entries(counts).some(([key, n]) => result[key] !== n))
        throw Error("ANALYTICS_MISMATCH");

      return result;
    },
    activate,
  );
}
