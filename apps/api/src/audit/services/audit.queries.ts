import { Injectable } from '@nestjs/common';
import { AuditQueryDTO, page, period } from '../../common/page';
import type { ListAuditRDO } from '../rdo/list-audit.rdo';

@Injectable()
export class AuditQueries {
  getAuditLog(org: string, q: AuditQueryDTO) {
    return page<ListAuditRDO['items'][number]>(
      'audit',
      `SELECT id,actor_id "actorId",action,entity_type "entityType",
      entity_id "entityId",time "createdAt",time sort_at,coalesce(changes,'{}') changes FROM audit_log WHERE org_id=$1
      AND ($2::timestamptz IS NULL OR time>=$2) AND ($3::timestamptz IS NULL OR time<$3)
      AND ($4::text IS NULL OR action=$4)`,
      [org, ...period(q), q.action ?? null],
      q,
    );
  }
}
