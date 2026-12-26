import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { IdempotencyService } from '../../core';
import { LedgerService } from '../../ledger';
import { AuditService } from '../../audit';
import { lockMembership } from '../../organization';
import type { PlaceBidInputDTO } from '../dto/bid.dto';
import type { PlaceBidRDO } from '../rdo/place-bid.rdo';
import { current, metrics } from '../../core/telemetry';
import { Trading, lockedAuction, updateOne } from './trading';
import { decide, minimum } from '../domain/bidding';
import { conflict, rejectBid, validatePrice } from './auction-errors';
import { notifyParticipants } from '../../notifications';

@Injectable()
export class BidService {
  constructor(
    private commands: IdempotencyService,
    private ledger: LedgerService,
    private audit: AuditService,
    private trading: Trading,
  ) {}
  async placeBid(input: PlaceBidInputDTO) {
    const stop = metrics.bid.startTimer();
    try {
      return await this.submit(input);
    } finally {
      stop();
    }
  }
  private submit(input: PlaceBidInputDTO) {
    const { actorId, orgId, amountMinor, idempotencyKey: key, requestId } = input;
    const auctionId = input.auctionId.toLowerCase();
    validatePrice(amountMinor);
    return this.commands.execute<PlaceBidRDO>(
      {
        actorId,
        orgId,
        key,
        requestId,
        operation: 'PLACE_BID',
        status: 201,
        method: 'POST',
        path: `/auctions/${auctionId}/bids`,
        body: { amountMinor },
        authorize: (m) => lockMembership(m, actorId, orgId, ['OWNER', 'TRADER']),
      },
      async (m) => {
        const locked = metrics.lock.startTimer();
        const a = await lockedAuction(m, auctionId).finally(() => {
          const elapsed = locked(),
            scope = current.getStore();
          if (scope) scope.lockMs = Math.round(elapsed * 1e6) / 1000;
        });
        if (
          a.seller_org_id === orgId ||
          (
            await m.query(
              `SELECT 1 FROM memberships WHERE org_id=$1 AND user_id=$2 AND status='active'`,
              [a.seller_org_id, actorId],
            )
          ).length
        )
          throw new ForbiddenException({
            code: 'OWN_AUCTION',
            message: 'Нельзя ставить на собственный лот',
          });
        if (!a.published_at) throw new NotFoundException();
        if (a.status !== 'PUBLISHED') conflict('BIDDING_CLOSED', 'Приём ставок завершён');
        const { leader, hold, wallet, t } = await this.trading.lockFunds(m, a, orgId);
        const decision = decide(
          a,
          t,
          amountMinor,
          wallet.available_minor,
          leader?.bidder_org_id === orgId,
          leader?.amount_minor,
        );
        if (!decision.accepted) rejectBid(decision);
        const { endsAt } = decision;
        const ordinal = a.bid_count + 1;
        const [{ id: bidId }] = await m.query<{ id: string }[]>(
          `INSERT INTO bids
        (auction_id,bidder_org_id,actor_id,amount_minor,ordinal,accepted_at,previous_ends_at,new_ends_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
          [auctionId, orgId, actorId, amountMinor, ordinal, t, a.ends_at, endsAt],
        );
        await m.query(
          `INSERT INTO auction_participants(auction_id,org_id,alias_no) VALUES($1,$2,$3)
        ON CONFLICT (auction_id,org_id) DO NOTHING`,
          [auctionId, orgId, ordinal],
        );
        const wallets = [];
        if (leader) {
          await updateOne(
            m,
            `UPDATE holds SET status='RELEASED',resolved_at=$2 WHERE id=$1 AND status='ACTIVE'`,
            [hold.id, t],
          );
          const release = await this.ledger.release(m, {
            orgId: leader.bidder_org_id,
            auctionId,
            businessRef: leader.id,
            amountMinor: leader.amount_minor,
          });
          wallets.push(...release.wallets);
        }
        await m.query(
          `INSERT INTO holds(auction_id,bid_id,wallet_id,amount_minor,bidder_org_id)
        VALUES($1,$2,$3,$4,$5)`,
          [auctionId, bidId, wallet.id, amountMinor, orgId],
        );
        wallets.push(
          ...(await this.ledger.hold(m, { orgId, auctionId, businessRef: bidId, amountMinor }))
            .wallets,
        );
        await updateOne(
          m,
          `UPDATE auctions SET bid_count=$2,leading_bid_id=$3,ends_at=$4,version=version+1,updated_at=$5
        WHERE id=$1 AND status='PUBLISHED' AND version=$6`,
          [auctionId, ordinal, bidId, endsAt, t, a.version],
        );
        a.bid_count = ordinal;
        a.ends_at = endsAt;
        a.version++;
        await this.audit.log(
          {
            orgId,
            actorId,
            requestId: requestId ?? null,
            action: 'BID_ACCEPTED',
            entityType: 'auction',
            entityId: auctionId,
            changes: { bidId, amountMinor, ordinal },
          },
          m,
        );
        const event = await this.trading.changed(m, a, 'BID_ACCEPTED', t, amountMinor, wallets);
        if (leader)
          await notifyParticipants(m, {
            auctionId,
            eventId: event,
            kind: 'OUTBID',
            orgId: leader.bidder_org_id,
          });
        return {
          auctionId,
          bidId,
          amountMinor,
          ordinal,
          version: a.version,
          acceptedAt: t.toISOString(),
          endsAt: endsAt.toISOString(),
          nextMinAmountMinor: minimum(a.start_minor!, a.step_minor!, amountMinor),
        };
      },
    );
  }
}
