import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { JournalKind } from '../../common/types';
import { WalletEntity } from '../entities/wallet.entity';

type Movement = { businessRef: string; amountMinor: string; auctionId: string };
type Reservation = Movement & { orgId: string };
type Account = ['ISSUANCE', null] | ['AVAILABLE' | 'HELD', string];

@Injectable()
export class LedgerService {
  async createWalletWithAccounts(m: EntityManager, orgId: string, currency: 'RUB') {
    const wallet = await m.save(m.create(WalletEntity, { org_id: orgId, currency }));
    await m.query(
      `INSERT INTO ledger_accounts(type,owner_id) VALUES ('AVAILABLE',$1),('HELD',$1)`,
      [orgId],
    );
    return wallet;
  }

  async lockWallets(m: EntityManager, orgIds: string[]) {
    const rows: WalletEntity[] = await m.query(
      'SELECT * FROM wallets WHERE org_id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',
      [orgIds],
    );
    if (rows.length !== new Set(orgIds).size) throw new Error('Missing wallet');
    return new Map(rows.map((row) => [row.org_id, row]));
  }

  async credit(m: EntityManager, orgId: string, issuance: string, amountMinor: string) {
    await this.lockWallets(m, [orgId]);
    await m.query(`INSERT INTO ledger_accounts(type) VALUES ('ISSUANCE') ON CONFLICT DO NOTHING`);
    return this.post(
      m,
      'DEMO_CREDIT',
      { businessRef: `${issuance}:${orgId}`, amountMinor, auctionId: null },
      ['ISSUANCE', null],
      ['AVAILABLE', orgId],
    );
  }

  hold(m: EntityManager, input: Reservation) {
    return this.post(m, 'HOLD', input, ['AVAILABLE', input.orgId], ['HELD', input.orgId]);
  }

  release(m: EntityManager, input: Reservation) {
    return this.post(m, 'RELEASE', input, ['HELD', input.orgId], ['AVAILABLE', input.orgId]);
  }

  settle(m: EntityManager, input: Movement & { buyerOrgId: string; sellerOrgId: string }) {
    if (input.buyerOrgId === input.sellerOrgId) throw new Error('Invalid settlement');
    return this.post(
      m,
      'SETTLE',
      input,
      ['HELD', input.buyerOrgId],
      ['AVAILABLE', input.sellerOrgId],
    );
  }

  // Кошельки уже заблокированы. Изменение остатков вычисляется из самих строк проводки.
  private async post(
    m: EntityManager,
    kind: JournalKind,
    input: { businessRef: string; amountMinor: string; auctionId: string | null },
    debit: Account,
    credit: Account,
  ) {
    if (!m.queryRunner?.isTransactionActive || !/^[1-9]\d*$/.test(input.amountMinor))
      throw new Error('Invalid ledger operation');
    const [{ id: transactionId }] = await m.query(
      `INSERT INTO journal_transactions(kind,business_ref,auction_id) VALUES($1,$2,$3) RETURNING id`,
      [kind, input.businessRef, input.auctionId],
    );
    const wallets = await m.query(
      `WITH lines AS (
      INSERT INTO journal_entries(transaction_id,account_id,signed_amount_minor,line_no)
      SELECT $1,a.id,v.amount,v.n FROM (VALUES
        ($2::text,$3::uuid,-$6::bigint,1),($4::text,$5::uuid,$6::bigint,2)
      ) v(type,owner,amount,n)
      JOIN ledger_accounts a ON a.type=v.type AND a.owner_id IS NOT DISTINCT FROM v.owner
      RETURNING account_id,signed_amount_minor
    ), changes AS (
      SELECT a.owner_id, sum(signed_amount_minor) FILTER(WHERE type='AVAILABLE') available,
        sum(signed_amount_minor) FILTER(WHERE type='HELD') held
      FROM lines JOIN ledger_accounts a ON a.id=account_id GROUP BY a.owner_id
    ), updated AS (
      UPDATE wallets w SET available_minor=w.available_minor+coalesce(c.available,0),
        held_minor=w.held_minor+coalesce(c.held,0),version=w.version+1,updated_at=clock_timestamp()
      FROM changes c WHERE c.owner_id=w.org_id RETURNING w.org_id,w.version
    ) SELECT * FROM updated`,
      [transactionId, ...debit, ...credit, input.amountMinor],
    );
    if (wallets.length !== (kind === 'SETTLE' ? 2 : 1)) throw new Error('Incomplete ledger update');
    return { transactionId, wallets: wallets as { org_id: string; version: string }[] };
  }
}
