import type { EntityManager } from 'typeorm';

type Notification = { auctionId: string; eventId: string } & (
  | { kind: 'OUTBID' | 'SOLD' | 'UNSOLD' | 'WON'; orgId: string }
  | { kind: 'LOST' }
);

// Включаем org_id в ключ: один сотрудник может представлять несколько участников.
export async function notifyParticipants(m: EntityManager, notice: Notification) {
  const { auctionId, eventId, kind } = notice;
  const orgId = notice.kind === 'LOST' ? null : notice.orgId;
  await m.query(
    `WITH recipients AS (
    INSERT INTO notifications(recipient_user_id,org_id,source_event_id,kind,resource_id)
    SELECT user_id,org_id,$2,$3,$4 FROM memberships WHERE status='active' AND (org_id=$1 OR
      ($3='LOST' AND org_id IN(SELECT p.org_id FROM auction_participants p JOIN deals d ON d.auction_id=p.auction_id
        WHERE p.auction_id=$4 AND p.org_id<>d.buyer_org_id)))
    ON CONFLICT(recipient_user_id,org_id,source_event_id,kind) WHERE source_event_id IS NOT NULL DO NOTHING
    RETURNING recipient_user_id,org_id
  ) INSERT INTO outbox(stream,aggregate_id,version,payload,correlation_id,traceparent)
    SELECT 'notifications',recipient_user_id,1,jsonb_build_object('orgId',org_id),e.correlation_id,e.traceparent
      FROM recipients CROSS JOIN outbox e WHERE e.event_id=$2`,
    [orgId, eventId, kind, auctionId],
  );
}
