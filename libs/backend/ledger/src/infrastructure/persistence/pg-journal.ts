import type { EntityManager } from "typeorm";
import type { Journal, RecordedPosting } from "../../application/ports";
import type { Posting } from "../../domain/posting";
import { requireTransaction } from "./transaction";

export class PostgresJournal implements Journal {
  constructor(private readonly manager: EntityManager) {}

  async append(posting: Posting): Promise<RecordedPosting> {
    const m = requireTransaction(this.manager);
    if (posting.kind === "DEMO_CREDIT")
      await m.query(
        `
          INSERT INTO ledger_accounts (type)
          VALUES ('ISSUANCE')
          ON CONFLICT DO NOTHING
        `,
      );

    const [{ id: transactionId }] = await m.query<{ id: string }[]>(
      `
        INSERT INTO journal_transactions (kind, business_ref, auction_id)
        VALUES ($1, $2, $3)
        RETURNING id
      `,
      [posting.kind, posting.businessRef, posting.auctionId],
    );
    // Остатки и версии считаются только по фактически записанным строкам журнала.
    const rows = await m.query<{ orgId: string; version: string; lineCount: number }[]>(
      `
        WITH lines AS (
          INSERT INTO journal_entries (transaction_id, account_id, signed_amount_minor, line_no)
          SELECT $1, a.id, v.amount, v.n
          FROM (
            VALUES
              ($2::text, $3::uuid, $4::bigint, 1),
              ($5::text, $6::uuid, $7::bigint, 2)
          ) v (type, owner, amount, n)
          JOIN ledger_accounts a ON a.type = v.type
            AND a.owner_id IS NOT DISTINCT FROM v.owner
          RETURNING account_id, signed_amount_minor
        ),
        changes AS (
          SELECT
            a.owner_id,
            sum(signed_amount_minor) FILTER (WHERE type = 'AVAILABLE') available,
            sum(signed_amount_minor) FILTER (WHERE type = 'HELD') held
          FROM lines
          JOIN ledger_accounts a ON a.id = account_id
          GROUP BY a.owner_id
        ),
        updated AS (
          UPDATE wallets w
          SET
            available_minor = w.available_minor + coalesce(c.available, 0),
            held_minor = w.held_minor + coalesce(c.held, 0),
            version = w.version + 1,
            updated_at = clock_timestamp()
          FROM changes c
          WHERE c.owner_id = w.org_id
          RETURNING w.org_id, w.version
        )
        SELECT
          org_id "orgId",
          version,
          (
            SELECT count(*)::int
            FROM lines
          ) "lineCount"
        FROM updated
      `,
      [transactionId, ...posting.entries.flatMap((e) => [e.type, e.ownerId, e.amount.toString()])],
    );
    const owners = new Set(posting.entries.map((e) => e.ownerId).filter(Boolean));
    if (
      rows[0]?.lineCount !== 2 ||
      rows.length !== owners.size ||
      rows.some((row) => !owners.has(row.orgId))
    )
      throw new Error("Incomplete ledger update");

    return { transactionId, wallets: rows.map(({ orgId, version }) => ({ orgId, version })) };
  }
}
