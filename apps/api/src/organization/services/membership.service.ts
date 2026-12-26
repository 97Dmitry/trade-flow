import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { AppDataSource } from '../../data-source';
import { MembershipEntity } from '../entities/membership.entity';
import { UnitOfWork } from '../../core';
import { AuditService } from '../../audit';
import { OutboxService } from '../../outbox';
import { lockMembership } from '../access';
import { MembershipRole } from '../../common/types';
import { MembershipViewRDO } from '../rdo/membership.rdo';
import type { MyOrganizationsRDO } from '../rdo/my-organizations.rdo';
import { page, PageDTO } from '../../common/page';

export type { MembershipRole } from '../../common/types';

@Injectable()
export class MembershipService {
  private get membershipRepo() {
    return AppDataSource.getRepository(MembershipEntity);
  }

  constructor(
    private readonly unit: UnitOfWork,
    private readonly audit: AuditService,
    private outbox: OutboxService,
  ) {}

  listForUser(userId: string, q: PageDTO) {
    return page<MyOrganizationsRDO>(
      'mine',
      `SELECT o.id,o.name,m.role,m.status,m.created_at sort_at
      FROM memberships m JOIN organizations o ON o.id=m.org_id WHERE m.user_id=$1 AND m.status='active' AND o.status='active'`,
      [userId],
      q,
    );
  }

  async listForOrg(orgId: string, requestingUserId: string, q: PageDTO) {
    const requesting = await this.membershipRepo.findOne({
      where: { org_id: orgId, user_id: requestingUserId, status: 'active' },
    });
    if (requesting?.role !== 'OWNER') {
      throw new NotFoundException('Организация не найдена или доступ запрещён');
    }

    return page<MembershipViewRDO>(
      'members',
      `SELECT m.id,m.org_id "orgId",o.name "orgName",m.user_id "userId",
      u.email_normalized "userEmail",u.display_name "userDisplayName",m.role,m.status,m.created_at sort_at
      FROM memberships m JOIN users u ON u.id=m.user_id JOIN organizations o ON o.id=m.org_id WHERE m.org_id=$1`,
      [orgId],
      q,
    );
  }

  async getMembership(userId: string, orgId: string) {
    const [membership] = await AppDataSource.query<
      { orgId: string; role: MembershipRole; name: string }[]
    >(
      `
      SELECT m.org_id "orgId",m.role,o.name FROM memberships m
      JOIN organizations o ON o.id=m.org_id
      WHERE m.user_id=$1 AND m.org_id=$2 AND m.status='active' AND o.status='active'`,
      [userId, orgId],
    );
    return membership ?? null;
  }

  updateRole(orgId: string, userId: string, role: MembershipRole, actorId: string) {
    return this.change(orgId, userId, actorId, role);
  }
  revoke(orgId: string, userId: string, actorId: string) {
    return this.change(orgId, userId, actorId);
  }
  private change(orgId: string, userId: string, actorId: string, role?: MembershipRole) {
    return this.unit.run(async (manager) => {
      await lockMembership(manager, actorId, orgId, ['OWNER']);
      if (actorId === userId || role === 'OWNER')
        throw new BadRequestException('Смена владельца запрещена');
      const member = await manager.findOne(MembershipEntity, {
        where: { org_id: orgId, user_id: userId, status: 'active' },
        lock: { mode: 'pessimistic_write' },
      });
      if (!member) throw new NotFoundException('Членство не найдено');
      if (member.role === 'OWNER') throw new BadRequestException('Смена владельца запрещена');
      if (role) member.role = role;
      else member.status = 'revoked';
      await manager.save(member);
      await this.outbox.save(manager, {
        stream: 'membership',
        aggregateId: orgId,
        version: 1,
        payload: {},
      });
      await this.audit.log(
        {
          actorId,
          orgId,
          requestId: null,
          action: role ? 'ROLE_CHANGED' : 'MEMBERSHIP_REVOKED',
          entityType: 'membership',
          entityId: member.id,
          changes: { role: member.role, status: member.status },
        },
        manager,
      );
      return member;
    });
  }
}
