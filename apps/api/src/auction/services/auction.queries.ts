import { Injectable, NotFoundException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { AppDataSource } from '../../data-source';
import { AuctionEntity } from '../entities/auction.entity';
import { UnitOfWork } from '../../core';
import { ListAuctionsQueryDTO } from '../dto/list-auctions-query.dto';
import { TimeService } from '../../core';
import { cursorFor } from '../../common/cursor';
import { project } from '../rdo/project';
type Org = { id: string; role: string };
type Row = AuctionEntity & {
  seller: string;
  category: string;
  price: string | null;
  leader: string | null;
};
const select = `SELECT a.*,o.name seller,c.label category,b.amount_minor price,b.bidder_org_id leader
  FROM auctions a JOIN organizations o ON o.id=a.seller_org_id LEFT JOIN categories c ON c.id=a.category_id
  LEFT JOIN bids b ON b.id=a.leading_bid_id`;

@Injectable()
export class AuctionQueries {
  constructor(
    private unit: UnitOfWork,
    private time: TimeService,
  ) {}
  categories() {
    return AppDataSource.query<{ id: string; code: string; label: string }[]>(
      'SELECT id,code,label FROM categories ORDER BY label',
    );
  }
  getAuction(id: string) {
    return AppDataSource.getRepository(AuctionEntity).findOneBy({ id });
  }
  private async visible(m: EntityManager, id: string, org: Org) {
    const [a] = await m.query<Row[]>(`${select} WHERE a.id=$1`, [id]);
    if (
      !a ||
      (!a.published_at && (a.seller_org_id !== org.id || !['MANAGER', 'OWNER'].includes(org.role)))
    )
      throw new NotFoundException();
    return a;
  }
  details(id: string, actorId: string, org: Org) {
    return this.unit.snapshot(async (m) => {
      const a = await this.visible(m, id, org);
      const card = project(a, await this.time.now(m), a.price);
      const [own] = await m.query(
        `SELECT EXISTS(SELECT FROM memberships WHERE user_id=$1 AND org_id=$2 AND status='active') seller,
        EXISTS(SELECT FROM auction_participants WHERE org_id=$3 AND auction_id=$4) participated`,
        [actorId, a.seller_org_id, org.id, id],
      );
      const isSeller = a.seller_org_id === org.id;
      const leading = a.leader === org.id;
      const manage = isSeller && ['OWNER', 'MANAGER'].includes(org.role);
      return {
        ...card,
        sellerName: a.seller,
        category: a.category,
        isSeller,
        isLeading: leading && a.status === 'PUBLISHED',
        participation: !own.participated
          ? null
          : a.status === 'SOLD'
            ? leading
              ? 'WON'
              : 'LOST'
            : leading
              ? 'LEADING'
              : 'OUTBID',
        canBid:
          !own.seller &&
          !leading &&
          ['OWNER', 'TRADER'].includes(org.role) &&
          card.phase === 'LIVE' &&
          card.nextMinAmountMinor !== null,
        canEdit: manage && a.status === 'DRAFT',
        canCancel: manage && !a.bid_count && ['DRAFT', 'LIVE', 'SCHEDULED'].includes(card.phase),
        bids: await this.bids(m, id, org.id, 20),
      };
    });
  }
  history(id: string, org: Org, query: { cursor?: string; limit?: number }) {
    return this.unit.snapshot(async (m) => {
      await this.visible(m, id, org);
      return this.bids(m, id, org.id, query.limit ?? 25, query.cursor);
    });
  }
  private async bids(m: EntityManager, id: string, orgId: string, limit: number, raw?: string) {
    const cursor = cursorFor({ id, orgId }, raw, 'ordinal');
    const rows = await m.query<
      {
        id: string;
        ordinal: number;
        amountMinor: string;
        acceptedAt: Date;
        alias: string;
        isMine: boolean;
      }[]
    >(
      `
      SELECT b.id,b.ordinal,b.amount_minor "amountMinor",b.accepted_at "acceptedAt",b.bidder_org_id=$2 "isMine",
        'Участник '||p.alias_no alias FROM bids b JOIN auction_participants p ON p.auction_id=b.auction_id AND p.org_id=b.bidder_org_id
      WHERE b.auction_id=$1 AND ($3::int IS NULL OR b.ordinal<$3) ORDER BY b.ordinal DESC LIMIT $4`,
      [id, orgId, cursor.value ?? null, limit + 1],
    );
    const last = rows[limit - 1];
    return {
      items: rows.slice(0, limit),
      nextCursor: rows.length > limit ? cursor.encode(last.ordinal, last.id) : null,
    };
  }
  async listAuctions({
    q,
    category,
    city,
    phase,
    minPriceMinor: min,
    maxPriceMinor: max,
    sort = 'ending_soon',
    cursor: raw,
    limit = 25,
  }: ListAuctionsQueryDTO) {
    const price = 'coalesce(b.amount_minor,a.start_minor)';
    const byPrice = sort.startsWith('price');
    const key = byPrice ? price : sort === 'newest' ? 'a.published_at' : 'a.ends_at';
    const desc = sort === 'price_desc' || sort === 'newest';
    const cursor = cursorFor(
      { q, category, city, phase, min, max, sort },
      raw,
      byPrice ? 'price' : 'time',
    );
    const t = await this.time.now();
    const rows = await AppDataSource.query<Row[]>(
      `${select} WHERE a.status='PUBLISHED'
      AND ($1::text IS NULL OR to_tsvector('russian',coalesce(a.title,'')||' '||coalesce(a.description,'')) @@ plainto_tsquery('russian',$1))
      AND ($2::text IS NULL OR c.code=$2) AND ($3::text IS NULL OR a.city ILIKE '%'||$3||'%')
      AND ($4::bigint IS NULL OR ${price}>=$4) AND ($5::bigint IS NULL OR ${price}<=$5)
      AND ($6::text IS NULL OR $6=CASE WHEN a.starts_at>$7 THEN 'SCHEDULED' WHEN a.ends_at>$7 THEN 'LIVE' ELSE 'SETTLING' END)
      AND ($8::${byPrice ? 'bigint' : 'timestamptz'} IS NULL OR (${key},a.id) ${desc ? '<' : '>'} ($8,$9::uuid))
      ORDER BY ${key} ${desc ? 'DESC' : 'ASC'},a.id ${desc ? 'DESC' : 'ASC'} LIMIT $10`,
      [
        q ?? null,
        category ?? null,
        city ?? null,
        min ?? null,
        max ?? null,
        phase ?? null,
        t,
        cursor.value ?? null,
        cursor.id ?? null,
        limit + 1,
      ],
    );
    const last = rows[limit - 1];
    return {
      items: rows
        .slice(0, limit)
        .map((a) => ({ ...project(a, t, a.price), sellerName: a.seller, category: a.category })),
      nextCursor:
        rows.length > limit
          ? cursor.encode(
              byPrice
                ? (last.price ?? last.start_minor)!
                : (sort === 'newest' ? last.published_at : last.ends_at)!,
              last.id,
            )
          : null,
    };
  }
}
