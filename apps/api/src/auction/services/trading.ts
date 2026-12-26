import { Injectable, NotFoundException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { AuctionEntity } from '../entities/auction.entity';
import type { BidEntity } from '../entities/bid.entity';
import type { HoldEntity } from '../entities/hold.entity';
import { LedgerService } from '../../ledger';
import { OutboxService } from '../../outbox';
import { TimeService } from '../../core';

export async function lockedAuction(m: EntityManager, id: string) {
  const [a] = await m.query<AuctionEntity[]>('SELECT * FROM auctions WHERE id=$1 FOR UPDATE', [id]);
  if (!a) throw new NotFoundException();
  return a;
}
export async function updateOne(m: EntityManager, sql: string, params: unknown[]) {
  const [, count] = await m.query(sql, params);
  if (count !== 1) throw new Error('Concurrent modification under row lock');
}
@Injectable()
export class Trading {
  constructor(
    private ledger: LedgerService,
    private outbox: OutboxService,
    private time: TimeService,
  ) {}

  // Вызывается после FOR UPDATE лота. Счета всегда блокируются раньше резерва.
  async lockFunds(m: EntityManager, a: AuctionEntity, orgId: string) {
    const [leader] = await m.query<BidEntity[]>(
      `SELECT * FROM bids WHERE id=$1 AND auction_id=$2`,
      [a.leading_bid_id, a.id],
    );
    if (!!leader !== a.bid_count > 0 || (leader && leader.ordinal !== a.bid_count))
      throw new Error('FIN-03: inconsistent leader');
    const wallets = await this.ledger.lockWallets(
      m,
      leader ? [orgId, leader.bidder_org_id] : [orgId],
    );
    const [hold] = await m.query<HoldEntity[]>(
      `SELECT * FROM holds WHERE auction_id=$1 AND status='ACTIVE' FOR UPDATE`,
      [a.id],
    );
    if (
      !!hold !== !!leader ||
      (leader &&
        (hold.bid_id !== leader.id ||
          hold.amount_minor !== leader.amount_minor ||
          hold.wallet_id !== wallets.get(leader.bidder_org_id)?.id))
    )
      throw new Error('FIN-03: inconsistent hold');
    return { leader, hold, wallet: wallets.get(orgId)!, t: await this.time.now(m) };
  }
  async changed(
    m: EntityManager,
    a: AuctionEntity,
    reason: 'PUBLISHED' | 'BID_ACCEPTED' | 'SOLD' | 'UNSOLD' | 'CANCELLED',
    t: Date,
    price?: string,
    wallets: { org_id: string; version: string }[] = [],
  ) {
    const { eventId } = await this.outbox.save(m, {
      stream: 'auction',
      aggregateId: a.id,
      version: a.version,
      occurredAt: t,
      payload: {
        reason,
        amountMinor: price ?? a.start_minor,
        bidCount: a.bid_count,
        endsAt: a.ends_at,
        status: a.status,
      },
    });
    for (const wallet of wallets)
      await this.outbox.save(m, {
        stream: 'wallet',
        aggregateId: wallet.org_id,
        version: wallet.version,
        occurredAt: t,
        payload: {},
      });
    return eventId;
  }
}
