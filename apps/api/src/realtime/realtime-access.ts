import { Injectable } from '@nestjs/common';
import type { MembershipRole } from '../common/types';
import { AppDataSource } from '../data-source';

type Audience = { sessionId: string; organizationId?: string };
export type Access = MembershipRole | 'SESSION';

@Injectable()
export class RealtimeAccess {
  // Позиция важна: у нескольких вкладок может быть одна сессия и разные организации.
  async check(audience: Audience[]): Promise<Map<number, Access>> {
    if (!audience.length) return new Map();
    const rows = await AppDataSource.query<{ index: number; access: Access }[]>(
      `
      SELECT (i.position - 1)::int AS index, coalesce(m.role, 'SESSION') AS access
      FROM unnest($1::uuid[], $2::uuid[]) WITH ORDINALITY AS i(session_id, org_id, position)
      JOIN sessions s ON s.id=i.session_id
      JOIN users u ON u.id=s.user_id AND u.status='active'
      LEFT JOIN memberships m ON m.user_id=s.user_id AND m.org_id=i.org_id AND m.status='active'
      LEFT JOIN organizations o ON o.id=m.org_id AND o.status='active'
      WHERE s.revoked_at IS NULL AND s.csrf_token IS NOT NULL AND s.expires_at>clock_timestamp()
        AND (i.org_id IS NULL OR o.id IS NOT NULL)`,
      [audience.map((a) => a.sessionId), audience.map((a) => a.organizationId ?? null)],
    );
    return new Map(rows.map((row) => [row.index, row.access]));
  }
}
