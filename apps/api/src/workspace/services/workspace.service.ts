import { Injectable, NotFoundException } from '@nestjs/common';
import { AppDataSource } from '../../data-source';
import { ParticipationsDTO, page } from '../../common/page';
import type { WorkspaceResultRDO, DealRDO } from '../rdo';
type Org = { id: string; role: string };

@Injectable()
export class WorkspaceService {
  list(org: Org, q: ParticipationsDTO, buying: boolean) {
    return page<WorkspaceResultRDO['items'][number]>(
      'lots',
      `SELECT * FROM (
      SELECT a.id,a.title,coalesce(b.amount_minor,a.start_minor) "amountMinor",a.ends_at "endsAt",a.created_at sort_at,
      CASE WHEN a.status<>'PUBLISHED' THEN a.status WHEN a.starts_at>statement_timestamp() THEN 'SCHEDULED'
        WHEN a.ends_at>statement_timestamp() THEN 'LIVE' ELSE 'SETTLING' END phase,
      CASE WHEN p.org_id IS NULL THEN NULL WHEN a.status='SOLD' THEN
        CASE WHEN b.bidder_org_id=$1 THEN 'WON' ELSE 'LOST' END
        WHEN b.bidder_org_id=$1 THEN 'LEADING' ELSE 'OUTBID' END participation
      FROM auctions a LEFT JOIN bids b ON b.id=a.leading_bid_id
      LEFT JOIN auction_participants p ON p.auction_id=a.id AND p.org_id=$1
      WHERE CASE WHEN $2::boolean THEN p.org_id IS NOT NULL ELSE a.seller_org_id=$1 AND
        (a.published_at IS NOT NULL OR $3::boolean) END
    ) lots WHERE ($4::text IS NULL OR phase=$4) AND ($5::text IS NULL OR participation=$5)`,
      [
        org.id,
        buying,
        ['OWNER', 'MANAGER'].includes(org.role),
        q.phase ?? null,
        q.participation ?? null,
      ],
      q,
    );
  }
  async deal(org: Org, id: string) {
    const [deal] = await AppDataSource.query<DealRDO[]>(
      `SELECT d.auction_id "auctionId",o.name counterparty,d.amount_minor "amountMinor",
      d.settled_at "settledAt",CASE WHEN $3::boolean THEN d.journal_transaction_id END "transactionId"
      FROM deals d JOIN organizations o ON o.id=CASE WHEN d.seller_org_id=$1 THEN d.buyer_org_id ELSE d.seller_org_id END
      WHERE d.auction_id=$2 AND $1 IN(d.seller_org_id,d.buyer_org_id)`,
      [org.id, id, org.role === 'OWNER'],
    );
    if (!deal) throw new NotFoundException();
    return deal;
  }
}
