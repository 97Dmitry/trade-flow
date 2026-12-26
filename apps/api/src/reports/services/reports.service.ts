import { Injectable } from '@nestjs/common';
import { AppDataSource } from '../../data-source';
import { period, PeriodDTO } from '../../common/page';
import type { ReportSummaryRDO } from '../rdo';

@Injectable()
export class ReportsService {
  async summary(orgId: string, q: PeriodDTO): Promise<ReportSummaryRDO> {
    const [from, to] = period(q);
    const [row] = await AppDataSource.query<Omit<ReportSummaryRDO, 'orgId' | 'period'>[]>(
      `
      WITH sales AS (SELECT d.*,p.org_id IS NOT NULL took_part FROM deals d
        LEFT JOIN auction_participants p ON p.auction_id=d.auction_id AND p.org_id=$1
        WHERE (p.org_id IS NOT NULL OR d.seller_org_id=$1 OR d.buyer_org_id=$1)
        AND ($2::timestamptz IS NULL OR d.settled_at>=$2) AND ($3::timestamptz IS NULL OR d.settled_at<$3))
      SELECT jsonb_build_object('count',count(*) FILTER(WHERE seller_org_id=$1),
        'sumMinor',coalesce(sum(amount_minor) FILTER(WHERE seller_org_id=$1),0)::text) sales,
        jsonb_build_object('count',count(*) FILTER(WHERE buyer_org_id=$1),
        'sumMinor',coalesce(sum(amount_minor) FILTER(WHERE buyer_org_id=$1),0)::text) purchases,
        round(100.0*count(*) FILTER(WHERE buyer_org_id=$1)/nullif(count(*) FILTER(WHERE took_part),0),2)::float8 "winRatePercent",
        (SELECT held_minor FROM wallets WHERE org_id=$1) "activeHoldsMinor" FROM sales`,
      [orgId, from, to],
    );
    return { orgId, period: { from, to }, ...row };
  }
}
