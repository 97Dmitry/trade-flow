import { OutboxService, page } from "@tradeflow/platform";
import type { EntityManager } from "typeorm";
import type { InboxTransaction } from "../application/mark-read";
import type {
  ListNotificationsRDO,
  NotificationItem,
  NotificationsQuery,
} from "../application/list-notifications";
import { recipientOrganization, type ParticipantNotice } from "../application/record-notification";
import { recipients } from "./recipient-projection";

export function notifyParticipants(m: EntityManager, notice: ParticipantNotice): Promise<void> {
  // Один пользователь может участвовать от нескольких компаний. Сигнал только для новых строк.
  return OutboxService.saveBatch(
    m,
    `
      INSERT INTO notifications (recipient_user_id, org_id, source_event_id, kind, resource_id)
      ${recipients}
      ON CONFLICT (recipient_user_id, org_id, source_event_id, kind)
      WHERE source_event_id IS NOT NULL DO NOTHING
      RETURNING
        source_event_id,
        'notifications' AS stream,
        recipient_user_id AS aggregate_id,
        1 AS version,
        jsonb_build_object('orgId', org_id) AS payload
    `,
    [recipientOrganization(notice), notice.eventId, notice.kind, notice.auctionId],
  );
}

export function list(
  org: string,
  user: string,
  q: NotificationsQuery,
): Promise<ListNotificationsRDO> {
  return page<NotificationItem>(
    "notifications",
    `
      SELECT
        id,
        kind,
        resource_id "resourceId",
        created_at "createdAt",
        read_at "readAt",
        created_at sort_at
      FROM notifications
      WHERE org_id = $1
        AND recipient_user_id = $2
        AND (
          NOT $3::boolean
          OR read_at IS NULL
        )
    `,
    [org, user, q.unread === "true"],
    q,
  );
}

export type MembershipLock = (m: EntityManager, user: string, org: string) => Promise<boolean>;

export function inbox(m: EntityManager, lockMember: MembershipLock): InboxTransaction {
  return {
    lockMember: (user, org) => lockMember(m, user, org),
    async markRead(org, user, id) {
      const [, count] = await m.query(
        `
          UPDATE notifications
          SET read_at = coalesce(read_at, clock_timestamp())
          WHERE org_id = $1
            AND recipient_user_id = $2
            AND id = $3
        `,
        [org, user, id],
      );

      return count > 0;
    },
  };
}
