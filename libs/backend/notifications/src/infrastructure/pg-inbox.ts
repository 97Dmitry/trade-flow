import { randomUUID } from "node:crypto";
import {
  OutboxService,
  page,
  appendIntegration,
  type NotificationRecorded,
} from "@tradeflow/platform";
import type { EntityManager } from "typeorm";
import type { InboxTransaction } from "../application/mark-read";
import type {
  ListNotificationsRDO,
  NotificationItem,
  NotificationsQuery,
} from "../application/list-notifications";
import { recipientOrganization, type ParticipantNotice } from "../application/record-notification";
import { recipients } from "./recipient-projection";

const insert = `
  INSERT INTO notifications (recipient_user_id, org_id, source_event_id, kind, resource_id)
  ${recipients}
  ON CONFLICT (recipient_user_id, org_id, source_event_id, kind)
  WHERE source_event_id IS NOT NULL DO NOTHING
  RETURNING
    id,
    created_at,
    recipient_user_id,
    org_id,
    kind,
    resource_id,
    source_event_id
`;

type Inserted = {
  id: string;
  created_at: Date;
  recipient_user_id: string;
  org_id: string;
  kind: ParticipantNotice["kind"];
  resource_id: string;
  source_event_id: string;
};

export async function notifyParticipants(
  m: EntityManager,
  ...notices: ParticipantNotice[]
): Promise<void> {
  const kafka = process.env.NOTIFICATION_TRANSPORT === "kafka";
  const facts: NotificationRecorded[] = [];

  for (const notice of notices) {
    const args = [recipientOrganization(notice), notice.eventId, notice.kind, notice.auctionId];

    if (!kafka) {
      await OutboxService.saveBatch(
        m,
        `${insert},
          'notifications' AS stream,
          recipient_user_id AS aggregate_id,
          1 AS version,
          jsonb_build_object('orgId', org_id) AS payload`,
        args,
      );
      continue;
    }

    if (!Number.isSafeInteger(notice.version)) throw new Error("Missing notification version");

    const rows = await m.query<Inserted[]>(insert, args);

    for (const row of rows) {
      const recordedAt = row.created_at.toISOString();

      facts.push({
        eventId: randomUUID(),
        eventType: "NotificationRecorded",
        schemaVersion: 1,
        auctionId: row.resource_id,
        aggregateVersion: String(notice.version),
        occurredAt: recordedAt,
        data: {
          notificationId: row.id,
          recipientUserId: row.recipient_user_id,
          orgId: row.org_id,
          kind: row.kind,
          recordedAt,
        },
      });
    }
  }

  // Общий набор SOLD/WON/LOST: один захват счётчиков в порядке UUID для всего закрытия.
  if (facts.length) {
    facts.sort(
      (a, b) => a.data.orgId.localeCompare(b.data.orgId) || a.data.kind.localeCompare(b.data.kind),
    );
    await appendIntegration(m, facts);
  }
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
