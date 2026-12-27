import {
  Controller,
  Get,
  Patch,
  Param,
  Req,
  Query,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import type { AuthRequest } from "../access";
import { NotificationService } from "@tradeflow/notifications";
import { NotificationsDTO } from "./dto";
import type { ListNotificationsRDO, MarkReadRDO } from "./rdo";

@Controller("notifications")
export class NotificationController {
  constructor(private readonly notifications: NotificationService) {}

  @Get() async list(
    @Req() req: AuthRequest,
    @Query() q: NotificationsDTO,
  ): Promise<ListNotificationsRDO> {
    const { items, nextCursor } = await this.notifications.list(
      req.organization!.id,
      req.user!.id,
      q,
    );

    return {
      items: items.map(({ id, kind, resourceId, createdAt, readAt }) => ({
        id,
        kind,
        resourceId,
        createdAt: createdAt.toISOString(),
        readAt: readAt?.toISOString() ?? null,
      })),
      nextCursor,
    };
  }

  @Patch(":id/read") async read(
    @Req() req: AuthRequest,
    @Param("id") id: string,
  ): Promise<MarkReadRDO> {
    const { status } = await this.notifications.read(req.organization!.id, req.user!.id, id);
    if (status === "forbidden") throw new ForbiddenException("Недостаточно прав");
    if (status === "missing") throw new NotFoundException();

    return { status };
  }
}
