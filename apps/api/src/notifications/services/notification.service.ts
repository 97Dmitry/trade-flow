import { Injectable, NotFoundException } from '@nestjs/common';
import { NotificationsDTO, page } from '../../common/page';
import { UnitOfWork } from '../../core';
import { lockMembership } from '../../organization';
import type { ListNotificationsRDO, MarkReadRDO } from '../rdo';

@Injectable()
export class NotificationService {
  constructor(private unit: UnitOfWork) {}
  list(org: string, user: string, q: NotificationsDTO) {
    return page<ListNotificationsRDO['items'][number]>(
      'notifications',
      `SELECT id,kind,resource_id "resourceId",
      created_at "createdAt",read_at "readAt",created_at sort_at FROM notifications
      WHERE org_id=$1 AND recipient_user_id=$2 AND (NOT $3::boolean OR read_at IS NULL)`,
      [org, user, q.unread === 'true'],
      q,
    );
  }
  read(org: string, user: string, id: string): Promise<MarkReadRDO> {
    return this.unit.run(async (m) => {
      await lockMembership(m, user, org, ['OWNER', 'MANAGER', 'TRADER', 'VIEWER']);
      const [, n] = await m.query(
        `UPDATE notifications SET read_at=coalesce(read_at,clock_timestamp())
        WHERE org_id=$1 AND recipient_user_id=$2 AND id=$3`,
        [org, user, id],
      );
      if (!n) throw new NotFoundException();
      return { status: 'read' };
    });
  }
}
