import { Injectable } from '@nestjs/common';
import { OrganizationEntity } from '../entities/organization.entity';
import { MembershipEntity } from '../entities/membership.entity';
import { LedgerService } from '../../ledger';
import { AuditService } from '../../audit';
import { IdempotencyService } from '../../core';

@Injectable()
export class OrganizationService {
  constructor(
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly commands: IdempotencyService,
  ) {}

  createOrganization(name: string, actorId: string, key?: string) {
    return this.commands.execute(
      {
        orgId: null,
        actorId,
        key,
        operation: 'CREATE_ORGANIZATION',
        method: 'POST',
        path: '/organizations',
        body: { name },
        status: 201,
      },
      async (manager) => {
        const org = await manager.save(
          manager.create(OrganizationEntity, { name, status: 'active' }),
        );
        await manager.save(
          manager.create(MembershipEntity, {
            org_id: org.id,
            user_id: actorId,
            role: 'OWNER',
            status: 'active',
          }),
        );
        await this.ledger.createWalletWithAccounts(manager, org.id, 'RUB');
        await this.audit.log(
          {
            actorId,
            orgId: org.id,
            requestId: null,
            action: 'ORGANIZATION_CREATED',
            entityType: 'organization',
            entityId: org.id,
            changes: { name },
          },
          manager,
        );
        return { id: org.id, name: org.name, status: org.status };
      },
    );
  }
}
