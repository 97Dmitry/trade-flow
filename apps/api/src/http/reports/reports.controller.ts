import { Controller, Get, Header, Query, Req } from "@nestjs/common";
import type { AuthRequest } from "../access";
import { ReportQueries } from "@tradeflow/reporting";
import { csv, PeriodDTO } from "../common";
import type { ReportSummaryRDO, SummaryCsvRDO } from "./rdo";

@Controller("reports")
export class ReportsController {
  constructor(private readonly reports: ReportQueries) {}

  @Get("summary") summary(
    @Req() req: AuthRequest,
    @Query() q: PeriodDTO,
  ): Promise<ReportSummaryRDO> {
    return this.reports.summary(req.organization!.id, q);
  }

  @Get("summary.csv")
  @Header("Content-Type", "text/csv; charset=utf-8")
  @Header("Content-Disposition", 'attachment; filename="summary.csv"')
  async export(@Req() req: AuthRequest, @Query() q: PeriodDTO): Promise<SummaryCsvRDO> {
    const r = await this.summary(req, q);

    return csv([
      [
        "orgId",
        "from",
        "to",
        "sales",
        "salesMinor",
        "purchases",
        "purchasesMinor",
        "winRatePercent",
        "activeHoldsMinor",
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
