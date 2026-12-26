import { Injectable } from '@nestjs/common';
import { UnitOfWork } from '../../core';
import { LedgerService } from '../../ledger';
import { AuditService } from '../../audit';
import type { AuctionEntity } from '../entities/auction.entity';
import { Trading, updateOne } from './trading';
import { metrics } from '../../core/telemetry';
import { notifyParticipants } from '../../notifications';

@Injectable()
export class AuctionClosingWorker {
  constructor(
    private unit: UnitOfWork,
    private ledger: LedgerService,
    private audit: AuditService,
    private trading: Trading,
  ) {}
  async closeNext() {
    let failedId: string | undefined;
    try {
      const lag = await this.unit.run(async (m) => {
        failedId = undefined;
        const [a] = await m.query<AuctionEntity[]>(`SELECT * FROM auctions WHERE status='PUBLISHED'
          AND ends_at<=statement_timestamp() AND (next_retry_at IS NULL OR next_retry_at<=statement_timestamp())
          ORDER BY ends_at,id LIMIT 1 FOR UPDATE SKIP LOCKED`);
        if (!a) return false;
        failedId = a.id;
        const { leader, hold, t } = await this.trading.lockFunds(m, a, a.seller_org_id);
        if (a.status !== 'PUBLISHED' || !a.ends_at || t < a.ends_at) return false;
        const wallets = [];
        if (leader) {
          await updateOne(
            m,
            `UPDATE holds SET status='CAPTURED',resolved_at=$2 WHERE id=$1 AND status='ACTIVE'`,
            [hold.id, t],
          );
          const result = await this.ledger.settle(m, {
            buyerOrgId: leader.bidder_org_id,
            sellerOrgId: a.seller_org_id,
            auctionId: a.id,
            businessRef: a.id,
            amountMinor: leader.amount_minor,
          });
          wallets.push(...result.wallets);
          await m.query(
            `INSERT INTO deals(auction_id,winning_bid_id,seller_org_id,buyer_org_id,amount_minor,journal_transaction_id,settled_at)
            VALUES($1,$2,$3,$4,$5,$6,$7)`,
            [
              a.id,
              leader.id,
              a.seller_org_id,
              leader.bidder_org_id,
              leader.amount_minor,
              result.transactionId,
              t,
            ],
          );
        }
        a.status = leader ? 'SOLD' : 'UNSOLD';
        await updateOne(
          m,
          `UPDATE auctions SET status=$2,version=version+1,settled_at=$3,updated_at=$3,next_retry_at=NULL,last_close_error=NULL
          WHERE id=$1 AND status='PUBLISHED' AND ends_at<=$3`,
          [a.id, a.status, t],
        );
        a.version++;
        const event = await this.trading.changed(m, a, a.status, t, leader?.amount_minor, wallets);
        await notifyParticipants(m, {
          auctionId: a.id,
          eventId: event,
          kind: a.status,
          orgId: a.seller_org_id,
        });
        for (const orgId of [a.seller_org_id, ...(leader ? [leader.bidder_org_id] : [])]) {
          await this.audit.log(
            {
              actorId: null,
              orgId,
              requestId: null,
              entityType: 'auction',
              entityId: a.id,
              action: a.status,
              changes: { amountMinor: leader?.amount_minor },
            },
            m,
          );
        }
        if (leader) {
          await notifyParticipants(m, {
            auctionId: a.id,
            eventId: event,
            kind: 'WON',
            orgId: leader.bidder_org_id,
          });
          await notifyParticipants(m, { auctionId: a.id, eventId: event, kind: 'LOST' });
        }
        return (+t - Number(a.ends_at)) / 1000;
      });
      if (lag === false) return false;
      metrics.closing.observe(lag);
      return true;
    } catch (error) {
      const code =
        error instanceof Error && error.message.startsWith('FIN-03')
          ? 'FIN-03'
          : 'SETTLEMENT_FAILED';
      if (failedId)
        await this.unit.run((m) =>
          m.query(
            `UPDATE auctions SET next_retry_at=clock_timestamp()+interval '5 seconds',last_close_error=$2
        WHERE id=$1 AND status='PUBLISHED' AND ends_at<=statement_timestamp()`,
            [failedId, code],
          ),
        );
      throw error;
    }
  }
}
