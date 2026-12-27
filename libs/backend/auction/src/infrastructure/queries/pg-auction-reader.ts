import { cursorFor, type TimeService, type UnitOfWork } from "@tradeflow/platform";
import type { EntityManager } from "typeorm";
import {
  AuctionReader,
  type AuctionOrg,
  type BidHistoryQuery,
  type ListAuctionsQuery,
  type PublicBid,
} from "../../application/ports/auction-reader.port";
import { project } from "../../application/queries/auction-card";
import { canManage } from "../../application/queries/auction.queries";
import { auctionState } from "../persistence/auction.mapper";
import type { AuctionEntity } from "../persistence/entities/auction.orm-entity";

type Row = AuctionEntity & {
  seller: string;
  category: string | null;
  price: string | null;
  leader: string | null;
};
const select = `SELECT a.*,o.name seller,c.label category,b.amount_minor price,b.bidder_org_id leader
  FROM auctions a JOIN organizations o ON o.id=a.seller_org_id LEFT JOIN categories c ON c.id=a.category_id
  LEFT JOIN bids b ON b.id=a.leading_bid_id`;

function card(row: Row, now: Date) {
  return {
    ...project(auctionState(row), now, row.price),
    sellerName: row.seller,
    category: row.category,
  };
}

export class PgAuctionReader extends AuctionReader {
  constructor(
    private readonly unit: UnitOfWork,
    private readonly time: TimeService,
  ) {
    super();
  }

  categories() {
    return this.unit.snapshot((m) =>
      m.query<{ id: string; code: string; label: string }[]>(
        "SELECT id,code,label FROM categories ORDER BY label",
      ),
    );
  }

  isPublished(id: string) {
    return this.unit.snapshot(async (m) => {
      const [row] = await m.query<{ published: boolean }[]>(
        "SELECT EXISTS(SELECT FROM auctions WHERE id=$1 AND published_at IS NOT NULL) published",
        [id],
      );

      return row.published;
    });
  }

  private async visible(m: EntityManager, id: string, actorId: string, org: AuctionOrg) {
    // Роль из guard пригодна для расчёта прав только пока она подтверждена в этом снимке.
    const [row] = await m.query<Row[]>(
      `${select}
       JOIN memberships viewer ON viewer.org_id=$2 AND viewer.user_id=$3
         AND viewer.status='active' AND viewer.role=$4
       JOIN organizations company ON company.id=viewer.org_id AND company.status='active'
       WHERE a.id=$1 AND (a.published_at IS NOT NULL OR ($5 AND a.seller_org_id=viewer.org_id))`,
      [id, org.id, actorId, org.role, canManage(org)],
    );

    return row;
  }

  details(id: string, actorId: string, org: AuctionOrg) {
    return this.unit.snapshot(async (m) => {
      const row = await this.visible(m, id, actorId, org);
      if (!row) return null;

      const now = await this.time.now(m);
      const [own] = await m.query<{ seller: boolean; participated: boolean }[]>(
        `SELECT EXISTS(SELECT FROM memberships WHERE user_id=$1 AND org_id=$2 AND status='active') seller,
         EXISTS(SELECT FROM auction_participants WHERE org_id=$3 AND auction_id=$4) participated`,
        [actorId, row.seller_org_id, org.id, id],
      );

      return {
        card: card(row, now),
        isSeller: row.seller_org_id === org.id,
        sellerMember: own.seller,
        participated: own.participated,
        leading: row.leader === org.id,
        bids: await this.bids(m, id, org.id, 20),
      };
    });
  }

  history(id: string, actorId: string, org: AuctionOrg, query: BidHistoryQuery) {
    return this.unit.snapshot(async (m) => {
      if (!(await this.visible(m, id, actorId, org))) return null;

      return this.bids(m, id, org.id, query.limit ?? 25, query.cursor);
    });
  }

  private async bids(m: EntityManager, id: string, orgId: string, limit: number, raw?: string) {
    const cursor = cursorFor({ id, orgId }, raw, "ordinal");
    const rows = await m.query<PublicBid[]>(
      `SELECT b.id,b.ordinal,b.amount_minor "amountMinor",b.accepted_at "acceptedAt",b.bidder_org_id=$2 "isMine",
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
    sort = "ending_soon",
    cursor: raw,
    limit = 25,
  }: ListAuctionsQuery) {
    const price = "coalesce(b.amount_minor,a.start_minor)";
    const byPrice = sort.startsWith("price");
    const key = byPrice ? price : sort === "newest" ? "a.published_at" : "a.ends_at";
    const desc = sort === "price_desc" || sort === "newest";
    const cursor = cursorFor(
      { q, category, city, phase, min, max, sort },
      raw,
      byPrice ? "price" : "time",
    );

    return this.unit.snapshot(async (m) => {
      const t = await this.time.now(m);
      const rows = await m.query<Row[]>(
        `${select} WHERE a.status='PUBLISHED'
        AND ($1::text IS NULL OR to_tsvector('russian',coalesce(a.title,'')||' '||coalesce(a.description,'')) @@ plainto_tsquery('russian',$1))
        AND ($2::text IS NULL OR c.code=$2) AND ($3::text IS NULL OR a.city ILIKE '%'||$3||'%')
        AND ($4::bigint IS NULL OR ${price}>=$4) AND ($5::bigint IS NULL OR ${price}<=$5)
        AND ($6::text IS NULL OR $6=CASE WHEN a.starts_at>$7 THEN 'SCHEDULED' WHEN a.ends_at>$7 THEN 'LIVE' ELSE 'SETTLING' END)
        AND ($8::${byPrice ? "bigint" : "timestamptz"} IS NULL OR (${key},a.id) ${desc ? "<" : ">"} ($8,$9::uuid))
        ORDER BY ${key} ${desc ? "DESC" : "ASC"},a.id ${desc ? "DESC" : "ASC"} LIMIT $10`,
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
        items: rows.slice(0, limit).map((row) => card(row, t)),
        nextCursor:
          rows.length > limit
            ? cursor.encode(
                byPrice
                  ? (last.price ?? last.start_minor)!
                  : (sort === "newest" ? last.published_at : last.ends_at)!,
                last.id,
              )
            : null,
      };
    });
  }
}
