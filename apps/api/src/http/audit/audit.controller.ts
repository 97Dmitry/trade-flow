import { Controller, Get, Req, Query } from "@nestjs/common";
import type { AuthRequest } from "../access/auth-request";
import { AuditQueries } from "@tradeflow/audit";
import { AuditQueryDTO } from "./dto/audit.dto";
import type { ListAuditRDO } from "./rdo/list-audit.rdo";

@Controller("audit")
export class AuditController {
  constructor(private readonly audit: AuditQueries) {}

  @Get() async list(@Req() req: AuthRequest, @Query() q: AuditQueryDTO): Promise<ListAuditRDO> {
    const { items, nextCursor } = await this.audit.getAuditLog(req.organization!.id, q);

    return {
      items: items.map(({ id, actorId, action, entityType, entityId, createdAt, changes }) => ({
        id,
        actorId,
        action,
        entityType,
        entityId,
        createdAt: createdAt.toISOString(),
        changes,
      })),
      nextCursor,
    };
  }
}
