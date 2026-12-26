import { ForbiddenException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { MembershipRole } from '../common/types';

export async function lockMembership(
  manager: EntityManager,
  actorId: string,
  orgId: string,
  roles: MembershipRole[],
) {
  const [member] = await manager.query<{ role: MembershipRole }[]>(
    `SELECT m.role FROM memberships m JOIN organizations o ON o.id=m.org_id
     WHERE m.user_id=$1 AND m.org_id=$2 AND m.status='active' AND o.status='active'
     FOR SHARE OF m,o`,
    [actorId, orgId],
  );
  if (!member || !roles.includes(member.role)) throw new ForbiddenException('Недостаточно прав');
}
