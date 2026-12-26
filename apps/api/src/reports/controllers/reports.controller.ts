import { Controller, Get, Header, Query, Req } from '@nestjs/common';
import type { AuthRequest } from '../../auth';
import { csv, PeriodDTO } from '../../common/page';
import { ReportsService } from '../services/reports.service';

@Controller('reports')
export class ReportsController {
  constructor(private reports: ReportsService) {}
  @Get('summary') summary(@Req() req: AuthRequest, @Query() q: PeriodDTO) {
    return this.reports.summary(req.organization!.id, q);
  }
  @Get('summary.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="summary.csv"')
  async export(@Req() req: AuthRequest, @Query() q: PeriodDTO) {
    const r = await this.summary(req, q);
    return csv([
      [
        'orgId',
        'from',
        'to',
        'sales',
        'salesMinor',
        'purchases',
        'purchasesMinor',
        'winRatePercent',
        'activeHoldsMinor',
      ],
      [
        r.orgId,
        r.period.from,
        r.period.to,
        r.sales.count,
        r.sales.sumMinor,
        r.purchases.count,
        r.purchases.sumMinor,
        r.winRatePercent,
        r.activeHoldsMinor,
      ],
    ]);
  }
}
