import { UnitOfWork } from "@tradeflow/platform";
import type { EntityManager } from "typeorm";

// FIN-05 требует сравнения состояний до и после команды и проверяется в сценариях торгов.
const checks = {
  "FIN-01": `
    SELECT t.id
    FROM journal_transactions t
    LEFT JOIN journal_entries e ON e.transaction_id = t.id
    LEFT JOIN ledger_accounts a ON e.account_id = a.id
    GROUP BY t.id
    HAVING count(e.id) <> 2
      OR count(DISTINCT a.id) <> 2
      OR sum(e.signed_amount_minor) <> 0
      OR bool_or(
        e.signed_amount_minor = 0
        OR a.currency <> 'RUB'
      )
  `,
  "FIN-02": `
    WITH balances AS (
      SELECT a.owner_id, a.type, coalesce(sum(e.signed_amount_minor), 0) amount
      FROM ledger_accounts a
      LEFT JOIN journal_entries e ON e.account_id = a.id
      GROUP BY a.owner_id, a.type
    )
    SELECT o.id
    FROM organizations o
    LEFT JOIN wallets w ON w.org_id = o.id
    LEFT JOIN balances a ON a.owner_id = o.id
      AND a.type = 'AVAILABLE'
    LEFT JOIN balances h ON h.owner_id = o.id
      AND h.type = 'HELD'
    WHERE w.id IS NULL
      OR w.currency <> 'RUB'
      OR w.available_minor IS DISTINCT FROM a.amount
      OR w.held_minor IS DISTINCT FROM h.amount

    UNION ALL

    SELECT NULL::uuid
    WHERE (
        SELECT coalesce(sum(available_minor::numeric + held_minor), 0)
        FROM wallets
      ) <> - (
        SELECT coalesce(sum(amount), 0)
        FROM balances
        WHERE type = 'ISSUANCE'
      )
      OR (
        SELECT coalesce(sum(amount), 0)
        FROM balances
      ) <> 0
      OR EXISTS (
        SELECT FROM balances
        WHERE type <> 'ISSUANCE'
          AND owner_id NOT IN (
            SELECT org_id
            FROM wallets
          )
      )
      OR EXISTS (
        SELECT FROM journal_entries e
        JOIN journal_transactions t ON t.id = e.transaction_id
        JOIN ledger_accounts a ON a.id = e.account_id
        WHERE (a.type = 'ISSUANCE') IS DISTINCT FROM (
            t.kind = 'DEMO_CREDIT'
            AND e.signed_amount_minor < 0
          )
      )
  `,
  "FIN-03": `
    SELECT w.id
    FROM wallets w
    LEFT JOIN holds h ON h.wallet_id = w.id
      AND h.status = 'ACTIVE'
    GROUP BY w.id
    HAVING w.held_minor <> coalesce(sum(h.amount_minor), 0)

    UNION ALL

    SELECT a.id
    FROM auctions a
    LEFT JOIN bids b ON b.id = a.leading_bid_id
    LEFT JOIN holds h ON h.auction_id = a.id
      AND h.status = 'ACTIVE'
    LEFT JOIN wallets w ON w.id = h.wallet_id
    WHERE (
        a.status = 'PUBLISHED'
        AND a.bid_count > 0
      ) <> (h.id IS NOT NULL)
      OR (
        h.id IS NOT NULL
        AND (
          h.bid_id IS DISTINCT FROM b.id
          OR w.org_id IS DISTINCT FROM b.bidder_org_id
          OR h.bidder_org_id IS DISTINCT FROM b.bidder_org_id
          OR h.amount_minor <> b.amount_minor
        )
      )
      OR a.bid_count <> (
        SELECT count(*)
        FROM bids
        WHERE auction_id = a.id
      )
      OR a.leading_bid_id IS DISTINCT FROM (
        SELECT id
        FROM bids
        WHERE auction_id = a.id
        ORDER BY amount_minor DESC, ordinal DESC
        LIMIT 1
      )
  `,
  "FIN-04": `
    WITH postings AS (
      SELECT
        t.*,
        p.signed_amount_minor amount,
        src.owner_id payer,
        dst.owner_id payee,
        src.type debit,
        dst.type credit
      FROM journal_transactions t
      JOIN journal_entries n ON n.transaction_id = t.id
        AND n.signed_amount_minor < 0
      JOIN journal_entries p ON p.transaction_id = t.id
        AND p.signed_amount_minor > 0
      JOIN ledger_accounts src ON src.id = n.account_id
      JOIN ledger_accounts dst ON dst.id = p.account_id
    )
    SELECT a.id
    FROM auctions a
    LEFT JOIN bids b ON b.id = a.leading_bid_id
    LEFT JOIN deals d ON d.auction_id = a.id
    LEFT JOIN postings s ON s.auction_id = a.id
      AND s.kind = 'SETTLE'
    WHERE (a.status = 'SOLD') <> (d.id IS NOT NULL)
      OR (a.status = 'SOLD') <> (s.id IS NOT NULL)
      OR (
        a.status = 'SOLD'
        AND (
          d.winning_bid_id IS DISTINCT FROM b.id
          OR d.amount_minor <> b.amount_minor
          OR d.buyer_org_id <> b.bidder_org_id
          OR d.seller_org_id <> a.seller_org_id
          OR s.id <> d.journal_transaction_id
          OR s.amount <> b.amount_minor
          OR s.payer <> d.buyer_org_id
          OR s.payee <> a.seller_org_id
          OR s.debit <> 'HELD'
          OR s.credit <> 'AVAILABLE'
          OR s.business_ref <> a.id::text
        )
      )

    UNION ALL

    SELECT b.id
    FROM bids b
    JOIN auctions a ON a.id = b.auction_id
    LEFT JOIN holds h ON h.bid_id = b.id
    LEFT JOIN wallets w ON w.id = h.wallet_id
    LEFT JOIN postings p ON p.kind = 'HOLD'
      AND p.business_ref = b.id::text
    LEFT JOIN postings r ON r.kind = 'RELEASE'
      AND r.business_ref = b.id::text
    WHERE h.id IS NULL
      OR p.id IS NULL
      OR h.amount_minor <> b.amount_minor
      OR h.auction_id <> a.id
      OR w.org_id <> b.bidder_org_id
      OR p.amount <> b.amount_minor
      OR p.payer <> b.bidder_org_id
      OR p.payee <> b.bidder_org_id
      OR p.debit <> 'AVAILABLE'
      OR p.credit <> 'HELD'
      OR h.status <> CASE
        WHEN b.id <> a.leading_bid_id THEN 'RELEASED'
        WHEN a.status = 'SOLD' THEN 'CAPTURED'
        ELSE 'ACTIVE'
      END
      OR (h.status = 'RELEASED') <> (r.id IS NOT NULL)
      OR (
        r.id IS NOT NULL
        AND (
          r.amount <> b.amount_minor
          OR r.payer <> b.bidder_org_id
          OR r.payee <> b.bidder_org_id
          OR r.debit <> 'HELD'
          OR r.credit <> 'AVAILABLE'
        )
      )

    UNION ALL

    SELECT t.id
    FROM postings t
    WHERE t.kind <> 'DEMO_CREDIT'
      AND (
        NOT EXISTS (
          SELECT FROM auctions
          WHERE id = t.auction_id
        )
        OR (
          t.kind IN ('HOLD', 'RELEASE')
          AND NOT EXISTS (
            SELECT FROM bids
            WHERE id::text = t.business_ref
              AND auction_id = t.auction_id
          )
        )
      )
  `,
};

export function reconcile() {
  return new UnitOfWork().snapshot(reconcileSnapshot);
}

export async function reconcileSnapshot(m: EntityManager) {
  const [counts] = await m.query<{ wallets: number; auctions: number }[]>(
    `
      SELECT
        (
          SELECT count(*)::int
          FROM wallets
        ) wallets,
        (
          SELECT count(*)::int
          FROM auctions
        ) auctions
    `,
  );
  const discrepancies: Record<string, number> = {};

  for (const [id, sql] of Object.entries(checks)) {
    const [{ total }] = await m.query<{ total: number }[]>(
      `SELECT count(*)::int total FROM (${sql}) problems`,
    );

    discrepancies[id] = total;
  }

  return { ...counts, discrepancies, ok: Object.values(discrepancies).every((n) => n === 0) };
}
