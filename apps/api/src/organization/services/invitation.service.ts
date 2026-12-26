import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import type { InvitationRole } from '../../common/types';
import { UnitOfWork } from '../../core';
import { IdempotencyService } from '../../core';
import { AuditService } from '../../audit';
import { lockMembership } from '../access';
import { page, PageDTO } from '../../common/page';
import type { InvitationRDO } from '../rdo/invitation.rdo';

const digest = (token: string) => createHash('sha256').update(token).digest('hex');

@Injectable()
export class InvitationService {
  constructor(
    private readonly unit: UnitOfWork,
    private readonly commands: IdempotencyService,
    private readonly audit: AuditService,
  ) {}

  pending(orgId: string, q: PageDTO) {
    return page<InvitationRDO>(
      'pending-invitations',
      `SELECT id,email_normalized email,role,
      expires_at "expiresAt",expires_at sort_at FROM invitations
      WHERE org_id=$1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>statement_timestamp()`,
      [orgId],
      q,
    );
  }

  async create(orgId: string, email: string, role: InvitationRole, actorId: string, key?: string) {
    const normalized = email.trim().toLowerCase();
    const token = randomBytes(32).toString('hex');
    const result = await this.commands.execute(
      {
        actorId,
        orgId,
        key,
        operation: 'CREATE_INVITATION',
        method: 'POST',
        path: '/invitations',
        body: { email: normalized, role },
        status: 201,
        authorize: (m) => lockMembership(m, actorId, orgId, ['OWNER']),
      },
      async (manager) => {
        const [{ id }] = await manager.query<{ id: string }[]>(
          `
        INSERT INTO invitations(org_id,email_normalized,role,creator_id,token_hash,expires_at)
        VALUES ($1,$2,$3,$4,$5,clock_timestamp()+interval '24 hours') RETURNING id`,
          [orgId, normalized, role, actorId, digest(token)],
        );
        await this.audit.log(
          {
            actorId,
            orgId,
            requestId: null,
            action: 'INVITATION_CREATED',
            entityType: 'invitation',
            entityId: id,
            changes: { role },
          },
          manager,
        );
        return { invitationId: id };
      },
    );
    if (result.replayed || !('invitationId' in result.body))
      throw new ConflictException('Ссылка уже выдана. Для замены отзовите приглашение.');
    return { ...result.body, token, message: 'Передайте ссылку получателю.' };
  }

  accept(token: string, actorId: string) {
    return this.unit.run(async (manager) => {
      const [invite] = await manager.query<
        { org_id: string; name: string; role: InvitationRole; id: string }[]
      >(
        `
        SELECT i.id,i.org_id,i.role,o.name FROM invitations i
        JOIN users u ON u.id=$2 AND u.email_normalized=i.email_normalized AND u.status='active'
        JOIN organizations o ON o.id=i.org_id AND o.status='active'
        WHERE i.token_hash=$1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL
        FOR UPDATE OF i`,
        [digest(token), actorId],
      );
      if (!invite) throw new NotFoundException('Приглашение недоступно');
      const [, count] = await manager.query(
        `UPDATE invitations SET accepted_at=clock_timestamp()
        WHERE id=$1 AND expires_at>clock_timestamp()`,
        [invite.id],
      );
      if (count !== 1) throw new NotFoundException('Приглашение недоступно');
      const [member] = await manager.query<{ id: string }[]>(
        `
        INSERT INTO memberships(org_id,user_id,role) VALUES ($1,$2,$3)
        ON CONFLICT (org_id,user_id) DO UPDATE SET role=excluded.role,status='active',updated_at=clock_timestamp()
        WHERE memberships.status='revoked' RETURNING id`,
        [invite.org_id, actorId, invite.role],
      );
      if (!member) throw new ConflictException('Членство уже активно');
      await this.audit.log(
        {
          actorId,
          orgId: invite.org_id,
          requestId: null,
          action: 'INVITATION_ACCEPTED',
          entityType: 'membership',
          entityId: member.id,
          changes: { role: invite.role },
        },
        manager,
      );
      return { orgId: invite.org_id, orgName: invite.name, role: invite.role };
    });
  }

  revoke(id: string, actorId: string, orgId: string) {
    return this.unit.run(async (manager) => {
      await lockMembership(manager, actorId, orgId, ['OWNER']);
      const [, count] = await manager.query(
        `UPDATE invitations SET revoked_at=clock_timestamp()
        WHERE id=$1 AND org_id=$2 AND accepted_at IS NULL AND revoked_at IS NULL`,
        [id, orgId],
      );
      if (count !== 1) throw new NotFoundException('Приглашение недоступно');
      await this.audit.log(
        {
          actorId,
          orgId,
          requestId: null,
          action: 'INVITATION_REVOKED',
          entityType: 'invitation',
          entityId: id,
          changes: null,
        },
        manager,
      );
    });
  }
}
