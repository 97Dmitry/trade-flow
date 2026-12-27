import { current, page, period } from "@tradeflow/platform";
import type { EntityManager } from "typeorm";
import { appendEntry, type AuditEntryDTO } from "../application/append-entry";
import type { AuditItem, AuditQuery, ListAuditRDO } from "../application/list-entries";

export class AuditService {
  async log(entry: AuditEntryDTO, m: EntityManager): Promise<void> {
    const row = appendEntry(entry, current.getStore()?.requestId);

    await m.query(
      `
        INSERT INTO audit_log (
          actor_id,
          org_id,
          request_id,
          action,
          entity_type,
          entity_id,
          changes,
          time
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, clock_timestamp())
      `,
      [
        row.actorId,
        row.orgId,
        row.requestId,
        row.action,
        row.entityType,
        row.entityId,
        JSON.stringify(row.changes),
      ],
    );
  }
}

export class AuditQueries {
  getAuditLog(org: string, q: AuditQuery): Promise<ListAuditRDO> {
    return page<AuditItem>(
      "audit",
      `
        SELECT
          id,
          actor_id "actorId",
          action,
          entity_type "entityType",
          entity_id "entityId",
          time "createdAt",
          time sort_at,
          coalesce(changes, '{}') changes
        FROM audit_log
        WHERE org_id = $1
          AND (
            $2::timestamptz IS NULL
            OR time >= $2
          )
          AND (
            $3::timestamptz IS NULL
            OR time < $3
          )
          AND (
            $4::text IS NULL
            OR action = $4
          )
      `,
      [org, ...period(q), q.action ?? null],
      q,
    );
  }
}
