import { Controller, Get, Patch, Param, Req, Query } from '@nestjs/common';
import type { AuthRequest } from '../../auth';
import { NotificationsDTO } from '../../common/page';
import { NotificationService } from '../services/notification.service';

@Controller('notifications')
export class NotificationController {
  constructor(private notifications: NotificationService) {}
  @Get() list(@Req() req: AuthRequest, @Query() q: NotificationsDTO) {
    return this.notifications.list(req.organization!.id, req.user!.id, q);
  }
  @Patch(':id/read') read(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.notifications.read(req.organization!.id, req.user!.id, id);
  }
}
