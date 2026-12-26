import { Controller, Get, Req, Query } from '@nestjs/common';
import type { AuthRequest } from '../../auth';
import { AuditQueryDTO } from '../../common/page';
import { AuditQueries } from '../services/audit.queries';

@Controller('audit')
export class AuditController {
  constructor(private audit: AuditQueries) {}
  @Get() list(@Req() req: AuthRequest, @Query() q: AuditQueryDTO) {
    return this.audit.getAuditLog(req.organization!.id, q);
  }
}
