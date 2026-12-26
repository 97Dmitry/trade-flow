import { Controller, Get, Req, Query, Param } from '@nestjs/common';
import type { AuthRequest } from '../../auth';
import { LotsDTO, ParticipationsDTO } from '../../common/page';
import { WorkspaceService } from '../services/workspace.service';

@Controller()
export class WorkspaceController {
  constructor(private workspace: WorkspaceService) {}
  @Get('me/auctions') selling(@Req() req: AuthRequest, @Query() q: LotsDTO) {
    return this.workspace.list(req.organization!, q, false);
  }
  @Get('me/participations') buying(@Req() req: AuthRequest, @Query() q: ParticipationsDTO) {
    return this.workspace.list(req.organization!, q, true);
  }
  @Get('deals/:auctionId') deal(@Req() req: AuthRequest, @Param('auctionId') id: string) {
    return this.workspace.deal(req.organization!, id);
  }
}
