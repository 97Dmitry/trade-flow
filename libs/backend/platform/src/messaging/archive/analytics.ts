import type { Client } from "pg";
import { verifyGeneration } from "./generation";
import type { BrokerAccess } from "../kafka";

// The reference is deliberately independent of the event log and read models.
// Amounts are text all the way to the offline verifier, including SQL sums.
async function reference(db: Client) {
  const bids = await db.query(`
    SELECT
      b.id,
      b.auction_id AS "auctionId",
      b.bidder_org_id AS "bidderOrgId",
      a.seller_org_id AS "sellerOrgId",
      b.amount_minor::text AS "amountMinor",
      b.ordinal::text,
      floor(extract(epoch FROM b.accepted_at) * 1000)::bigint::text AS "acceptedAt",
      coalesce(floor(extract(epoch FROM b.previous_ends_at) * 1000)::bigint::text, '') AS "previousEndsAt",
      floor(extract(epoch FROM b.new_ends_at) * 1000)::bigint::text AS "endsAt",
      c.code AS "categoryCode"
    FROM bids b
    JOIN auctions a ON a.id = b.auction_id
    JOIN categories c ON c.id = a.category_id
    ORDER BY b.id
  `);
  const deals = await db.query(`
    SELECT
      id,
      auction_id AS "auctionId",
      winning_bid_id AS "winningBidId",
      seller_org_id AS "sellerOrgId",
      buyer_org_id AS "buyerOrgId",
      amount_minor::text AS "amountMinor",
      floor(extract(epoch FROM settled_at) * 1000)::bigint::text AS "settledAt"
    FROM deals
    ORDER BY id
  `);
  const lots = await db.query(
    `
      SELECT a.id, a.version::text, a.status, c.code AS "categoryCode"
      FROM auctions a
      JOIN categories c ON c.id = a.category_id
      WHERE a.published_at IS NOT NULL
      ORDER BY a.id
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

  const controls = await db.query(`
    WITH activity AS (
      SELECT
        a.seller_org_id,
        b.auction_id,
        to_char(b.accepted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
        floor(extract(epoch FROM b.accepted_at) * 1000) AS accepted,
        floor(extract(epoch FROM b.previous_ends_at) * 1000) AS previous,
        floor(extract(epoch FROM b.new_ends_at) * 1000) AS deadline
      FROM bids b
      JOIN auctions a ON a.id = b.auction_id
    )
    SELECT
      'turnover:' || to_char(d.settled_at AT TIME ZONE 'UTC', bucket) || ':' || c.code AS id,
      count(*)::int AS total,
      sum(d.amount_minor)::text AS "sumMinor",
      0 AS known,
      0 AS late,
      0 AS extended
    FROM deals d
    JOIN auctions a ON a.id = d.auction_id
    JOIN categories c ON c.id = a.category_id
    CROSS JOIN (VALUES ('YYYY-MM-DD'), ('YYYY-MM')) AS buckets(bucket)
    GROUP BY 1
    UNION ALL
    SELECT
      'activity:' || day || ':' || seller_org_id AS id,
      count(*)::int,
      '0',
      count(previous)::int,
      (count(*) FILTER (WHERE previous - accepted BETWEEN 1 AND 30000))::int,
      (count(DISTINCT auction_id) FILTER (WHERE deadline > previous))::int
    FROM activity
    GROUP BY 1
    ORDER BY id
  `);

  return {
    bids: bids.rows,
    deals: deals.rows,
    lots: lots.rows,
    reports: reports.rows,
    controls: controls.rows,
  };
}

export async function verifyAnalytics(
  url: string,
  auth: BrokerAccess,
  generation: string,
  check: (
    expected: Awaited<ReturnType<typeof reference>> & { live?: boolean; eventIds?: string[] },
  ) => Promise<Record<string, number>>,
  activate = false,
  live = false,
) {
  if (!/^g[0-9]{1,16}$/.test(generation)) throw Error("BAD_GENERATION");

  return verifyGeneration(
    url,
    auth,
    "analytics",
    generation,
    reference,
    async (expected, _db, eventIds) => {
      const counts = Object.fromEntries(Object.entries(expected).map(([k, v]) => [k, v.length]));
      const result = await check(live ? { ...expected, live: true, eventIds } : expected);
      if (!result || Object.entries(counts).some(([key, n]) => result[key] !== n))
        throw Error("ANALYTICS_MISMATCH");

      return result;
    },
    activate,
    undefined,
    live,
  );
}
