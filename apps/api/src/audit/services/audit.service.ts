import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { AuditEntryDTO } from '../dto/audit.dto';
import { current } from '../../core/telemetry';

@Injectable()
export class AuditService {
  async log(entry: AuditEntryDTO, manager: EntityManager) {
    await manager.query(
      `INSERT INTO audit_log(actor_id,org_id,request_id,action,entity_type,entity_id,changes,time)
      VALUES($1,$2,$3,$4,$5,$6,$7,clock_timestamp())`,
      [
        entry.actorId,
        entry.orgId,
        entry.requestId ?? current.getStore()?.requestId ?? null,
        entry.action,
        entry.entityType,
        entry.entityId,
        JSON.stringify(entry.changes ?? {}),
      ],
    );
  }
}
