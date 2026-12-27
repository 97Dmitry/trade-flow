import { AppDataSource } from "@tradeflow/platform";
import type { EntityManager } from "typeorm";
import type { MembershipRole } from "../domain/membership.policy";
import { lockMembershipActivation } from "./persistence/pg-membership.repository";

type Audience = { sessionId: string; organizationId?: string };

export async function isActiveMember(m: EntityManager, actorId: string, orgId: string) {
  await lockMembershipActivation(m, actorId, orgId, "check");
  // Отдельный запрос READ COMMITTED видит принятие приглашения после ожидания.
  const rows = await m.query<{ member: number }[]>(
    `
      SELECT 1 AS member
      FROM memberships
      WHERE user_id = $1
        AND org_id = $2
        AND status = 'active'
    `,
    [actorId, orgId],
  );

  return rows.length > 0;
}

// Один снимок сессий и членств. Позиция различает вкладки одной сессии.
export async function checkSessionMemberships(
  audience: readonly Audience[],
): Promise<Map<number, MembershipRole | "SESSION">> {
  if (!audience.length) return new Map();

  const rows = await AppDataSource.query<{ index: number; access: MembershipRole | "SESSION" }[]>(
    `
      SELECT (i.position - 1)::int AS index, coalesce(m.role, 'SESSION') AS access
      FROM unnest($1::uuid[], $2::uuid[]) WITH ORDINALITY AS i (session_id, org_id, position)
      JOIN sessions s ON s.id = i.session_id
      JOIN users u ON u.id = s.user_id
        AND u.status = 'active'
      LEFT JOIN memberships m ON m.user_id = s.user_id
        AND m.org_id = i.org_id
        AND m.status = 'active'
      LEFT JOIN organizations o ON o.id = m.org_id
        AND o.status = 'active'
      WHERE s.revoked_at IS NULL
        AND s.csrf_token IS NOT NULL
        AND s.expires_at > clock_timestamp()
        AND (
          i.org_id IS NULL
          OR o.id IS NOT NULL
        )
    `,
    [audience.map((a) => a.sessionId), audience.map((a) => a.organizationId ?? null)],
  );

  return new Map(rows.map((row) => [row.index, row.access]));
}
