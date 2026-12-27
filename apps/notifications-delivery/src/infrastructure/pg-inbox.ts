import { Pool } from "pg";
import { ProjectionConflict, log, type NotificationRecorded } from "@tradeflow/platform";
import type { Signal } from "../application/dispatch-signal";
import type { Inbox } from "../application/record-delivery";

export class PgInbox implements Inbox {
  private readonly db: Pool;

  constructor(url: string) {
    if (new URL(url).username !== "tf_notifications") throw Error("Delivery role required");
    this.db = new Pool({
      connectionString: url,
      max: 6,
      connectionTimeoutMillis: 3000,
      statement_timeout: 4000,
    });
    this.db.on("error", () => log.warn({ code: "DELIVERY_DB_UNAVAILABLE" }));
  }

  async record(event: NotificationRecorded) {
    const { notificationId, recipientUserId, orgId, recordedAt, kind } = event.data;
    const params = [
      event.eventId,
      notificationId,
      recipientUserId,
      orgId,
      event.auctionId,
      event.aggregateVersion,
      kind,
      recordedAt,
    ];
    // Автофиксация INSERT завершается до выхода из обработчика Kafka.
    const saved = await this.db.query(
      `
        INSERT INTO notification_delivery.inbox (
          event_id,
          notification_id,
          recipient_id,
          org_id,
          auction_id,
          aggregate_version,
          kind,
          recorded_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        ON CONFLICT DO NOTHING
      `,
      params,
    );
    if (saved.rowCount) return true;

    const same = await this.db.query(
      `
        SELECT 1
        FROM notification_delivery.inbox
        WHERE event_id = $1
          AND notification_id = $2
          AND recipient_id = $3
          AND org_id = $4
          AND auction_id = $5
          AND aggregate_version = $6
          AND kind = $7
          AND recorded_at = $8
      `,
      params,
    );
    if (!same.rowCount) throw new ProjectionConflict();

    return false;
  }

  async claim() {
    return (
      await this.db.query<Signal>(`
        WITH selected AS (
          SELECT event_id
          FROM notification_delivery.inbox
          WHERE status <> 'delivered'
            AND available_at <= statement_timestamp()
          ORDER BY available_at, event_id
          LIMIT 16
          FOR UPDATE SKIP LOCKED
        )
        UPDATE notification_delivery.inbox i
        SET
          status = 'leased',
          lease_token = gen_random_uuid(),
          available_at = clock_timestamp() + interval '15 seconds',
          attempts = attempts + 1
        FROM selected
        WHERE i.event_id = selected.event_id
        RETURNING i.event_id, recipient_id, org_id, recorded_at, lease_token
      `)
    ).rows;
  }

  async finish(row: Signal, sent: boolean) {
    const updated = await this.db.query(
      `
        UPDATE notification_delivery.inbox
        SET
          status = CASE
            WHEN $3 THEN 'delivered'
            ELSE 'pending'
          END,
          delivered_at = CASE
            WHEN $3 THEN clock_timestamp()
          END,
          lease_token = NULL,
          available_at = clock_timestamp() + interval '0.25 seconds' * power(2, least(attempts, 7))
        WHERE event_id = $1
          AND lease_token = $2
          AND status = 'leased'
          AND available_at > clock_timestamp()
      `,
      [row.event_id, row.lease_token, sent],
    );

    return updated.rowCount === 1;
  }

  async stats() {
    return (
      await this.db.query<{ pending: string; age: string }>(`
        SELECT
          count(*) pending,
          greatest(0, date_part('epoch', statement_timestamp() - min(received_at))) age
        FROM notification_delivery.inbox
        WHERE status <> 'delivered'
      `)
    ).rows[0]!;
  }

  onModuleDestroy() {
    return this.db.end();
  }
}
