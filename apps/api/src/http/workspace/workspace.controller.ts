import { Controller, Get, Req, Query, Param, NotFoundException } from "@nestjs/common";
import { GetDeal } from "@tradeflow/auction";
import { WorkspaceQueries } from "@tradeflow/reporting";
import type { AuthRequest } from "../access/auth-request";
import { LotsDTO, ParticipationsDTO } from "./dto/lots.dto";
import type { WorkspaceResultRDO, DealRDO } from "./rdo/workspace-lots.rdo";

@Controller()
export class WorkspaceController {
  constructor(
    private readonly workspace: WorkspaceQueries,
    private readonly getDeal: GetDeal,
  ) {}

  @Get("me/auctions") selling(
    @Req() req: AuthRequest,
    @Query() q: LotsDTO,
  ): Promise<WorkspaceResultRDO> {
    return this.workspace.selling(req.organization!, q);
  }

  @Get("me/participations") buying(
    @Req() req: AuthRequest,
    @Query() q: ParticipationsDTO,
  ): Promise<WorkspaceResultRDO> {
    return this.workspace.buying(req.organization!, q);
  }

  @Get("deals/:auctionId") async deal(
    @Req() req: AuthRequest,
    @Param("auctionId") id: string,
  ): Promise<DealRDO> {
    const deal = await this.getDeal.execute(req.organization!, id);
    if (deal === null) throw new NotFoundException();

    return deal;
  }
}
